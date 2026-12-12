import type { ErpAdapter } from '../adapter.js';
import type { ErpProviderId } from '../registry.js';
import type { GoodsReceipt, PurchaseOrder } from '../types.js';
import type { Clock, Random } from './clock.js';
import { withRetry, type RetryPolicy } from './retry.js';

export type RecordKind = 'purchase_order' | 'goods_receipt';

/**
 * Kontrakt: `sink.save*` MUSI byc idempotentny po kluczu naturalnym (numer dokumentu); klucz przekazywany jest tez jako `idempotencyKey`.
 * Gdy `store.add` rzuci po udanym zapisie, import ponawia `add` (ADD_ATTEMPTS razy); po wyczerpaniu rekord liczy sie jako zaimportowany
 * (zapis sie udal), a blad trafia do `failures` z kind `key_store`. Ponowny import wywola save z TYM SAMYM kluczem, wiec sink deduplikuje.
 */
/** Magazyn kluczy zewnetrznych (w produkcji tabela w DB; tu port). Klucz: provider:kind:externalId. */
export interface ImportedKeyStore {
  has(key: string): Promise<boolean>;
  add(key: string): Promise<void>;
  /**
   * Atomowy claim klucza przed zapisem (INSERT ... ON CONFLICT DO NOTHING / SKIP LOCKED). true = tylko ta instancja przetwarza rekord;
   * false = inna instancja juz go przetwarza lub zaimportowala (liczone jako duplikat). Opcjonalny dla wstecznej zgodnosci.
   */
  claim?(key: string): Promise<boolean>;
  /** Zwolnienie claimu po nieudanym zapisie (rekord wroci przy kolejnym imporcie). */
  release?(key: string): Promise<void>;
}
export class MemoryKeyStore implements ImportedKeyStore {
  readonly keys = new Set<string>();
  readonly claims = new Set<string>();
  claim(key: string): Promise<boolean> {
    // Synchroniczne sprawdz-i-ustaw: atomowe w jednowatkowym event loopie.
    if (this.keys.has(key) || this.claims.has(key)) return Promise.resolve(false);
    this.claims.add(key);
    return Promise.resolve(true);
  }
  release(key: string): Promise<void> {
    this.claims.delete(key);
    return Promise.resolve();
  }
  has(key: string): Promise<boolean> {
    return Promise.resolve(this.keys.has(key));
  }
  add(key: string): Promise<void> {
    this.keys.add(key);
    this.claims.delete(key);
    return Promise.resolve();
  }
}

/** Ujscie importu (zapis kanonicznych rekordow po stronie ACOS). Rzucenie = blad rekordu, nie calego importu. */
export interface ImportSink {
  savePurchaseOrder(po: PurchaseOrder, idempotencyKey?: string): Promise<void>;
  saveGoodsReceipt(gr: GoodsReceipt, idempotencyKey?: string): Promise<void>;
}

export interface ImportFailure {
  kind: RecordKind | 'fetch' | 'key_store';
  /** Identyfikator zewnetrzny (brak dla bledu pobierania). */
  externalId?: string;
  message: string;
  attempts?: number;
}

export interface ImportReport {
  provider: ErpProviderId;
  since: string;
  fetched: { purchaseOrders: number; goodsReceipts: number };
  imported: { purchaseOrders: number; goodsReceipts: number };
  /** Pominiete jako duplikaty (juz zaimportowane lub powtorzone w paczce). */
  duplicates: number;
  failures: ImportFailure[];
  retries: number;
  /** ok = bez bledow; partial = czesc zaimportowana lub czesc zrodel padla; failed = nic nie zaimportowano i byly bledy. */
  status: 'ok' | 'partial' | 'failed';
}

export interface ImportDeps {
  provider: ErpProviderId;
  adapter: ErpAdapter;
  store: ImportedKeyStore;
  sink: ImportSink;
  clock: Clock;
  random: Random;
  retry?: RetryPolicy;
}

export const externalKey = (provider: ErpProviderId, kind: RecordKind, id: string): string => `${provider}:${kind}:${id}`;

const ADD_ATTEMPTS = 3;

const msg = (e: unknown): string => (e instanceof Error ? e.message : 'nieznany blad');

/**
 * Import end-to-end: pobranie (retry z backoffem; limit zapytan przez rateLimitedFetch na poziomie HTTP), dedup po id zewnetrznym, zapis per rekord.
 * Bledy czesciowe: padniecie jednego zrodla (PO albo GR) lub zapisu pojedynczego rekordu nie przerywa reszty;
 * klucz trafia do magazynu dopiero po udanym zapisie, wiec nieudane rekordy wroca przy kolejnym imporcie.
 */
export async function runImport(deps: ImportDeps, since: string): Promise<ImportReport> {
  const report: ImportReport = {
    provider: deps.provider,
    since,
    fetched: { purchaseOrders: 0, goodsReceipts: 0 },
    imported: { purchaseOrders: 0, goodsReceipts: 0 },
    duplicates: 0,
    failures: [],
    retries: 0,
    status: 'ok',
  };
  const fetchWith = async <T>(call: () => Promise<T>): Promise<T | null> => {
    try {
      const { value } = await withRetry(
        call,
        { clock: deps.clock, random: deps.random, ...(deps.retry ? { policy: deps.retry } : {}), onRetry: () => { report.retries++; } },
      );
      return value;
    } catch (e) {
      const attempts = (e as { attempts?: number }).attempts;
      report.failures.push({ kind: 'fetch', message: msg(e), ...(attempts !== undefined ? { attempts } : {}) });
      return null;
    }
  };

  const drain = (): void => {
    for (const s of deps.adapter.drainSkipped?.() ?? []) report.failures.push({ kind: s.kind, ...(s.externalId ? { externalId: s.externalId } : {}), message: s.message });
  };
  const pos = await fetchWith(() => deps.adapter.listPurchaseOrders(since));
  drain();
  const grs = await fetchWith(() => deps.adapter.listGoodsReceipts(since));
  drain();
  const seen = new Set<string>();

  const handle = async <T>(kind: RecordKind, list: T[], idOf: (r: T) => string, save: (r: T, key: string) => Promise<void>, counter: 'purchaseOrders' | 'goodsReceipts'): Promise<void> => {
    report.fetched[counter] = list.length;
    for (const rec of list) {
      const id = idOf(rec);
      const key = externalKey(deps.provider, kind, id);
      if (seen.has(key)) {
        report.duplicates++;
        continue;
      }
      // Blad magazynu kluczy (np. klucz odrzucony przez CHECK) dotyczy jednego rekordu: nie moze zatrzymac calego importu (trucizna w kolejce).
      try {
        if (await deps.store.has(key)) {
          report.duplicates++;
          continue;
        }
        seen.add(key);
        if (deps.store.claim) {
          if (!(await deps.store.claim(key))) {
            // Inna instancja przetwarza rekord: jej zapis moze sie nie udac, a uruchomienie "ok" przesunelo by HWM za ten rekord.
            // Dlatego to nie jest czysty duplikat: zglaszamy blad, zeby HWM nie przesunal sie (kolejny bieg zweryfikuje przez has()).
            report.duplicates++;
            report.failures.push({ kind: 'key_store', externalId: id, message: 'claim zajety przez inna instancje' });
            continue;
          }
        }
      } catch (e) {
        report.failures.push({ kind: 'key_store', externalId: id, message: msg(e) });
        continue;
      }
      try {
        await save(rec, key);
      } catch (e) {
        await deps.store.release?.(key).catch(() => undefined);
        report.failures.push({ kind, externalId: id, message: msg(e) });
        continue;
      }
      // Zapis sie udal: wyjatek z add nie moze go cofnac ani zdublowac (rekord liczony jako zaimportowany).
      report.imported[counter]++;
      let lastErr: unknown;
      for (let i = 0; i < ADD_ATTEMPTS; i++) {
        try {
          await deps.store.add(key);
          lastErr = undefined;
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr !== undefined) report.failures.push({ kind: 'key_store', externalId: id, message: msg(lastErr) });
    }
  };
  if (pos) await handle('purchase_order', pos, (p) => p.poNumber, (p, k) => deps.sink.savePurchaseOrder(p, k), 'purchaseOrders');
  if (grs) await handle('goods_receipt', grs, (g) => g.grNumber, (g, k) => deps.sink.saveGoodsReceipt(g, k), 'goodsReceipts');

  const importedAny = report.imported.purchaseOrders + report.imported.goodsReceipts > 0;
  if (report.failures.length > 0) report.status = importedAny || report.duplicates > 0 ? 'partial' : 'failed';
  return report;
}
