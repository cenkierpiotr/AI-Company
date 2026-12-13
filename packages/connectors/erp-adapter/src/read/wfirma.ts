import { ErpAdapterError, MAX_PAGES, asRec, assertSafeBaseUrl, erpPostJson, isoDay, nipHash, sku64, str, toMinor, toQty, type FetchLike } from '../http.js';
import type { RetryDeps } from '../pipeline/retry.js';
import { aggregateBalances, assertPage, readRetry, remainingMinor, skip, toPage, type BalanceRow, type Skipped } from './common.js';
import { ERP_READ_PAGE_SIZE, type ErpBalance, type ErpContractor, type ErpPage, type ErpProduct, type ErpReadPort } from './types.js';

// wFirma API2 (odczyt). Zrodlo: https://doc.wfirma.pl (sekcje "Konstruowanie zapytan find", kontrahenci, towary, faktury; odczyt 2026-12-12).
// Wzorzec jak w providers/wfirma.ts: POST /<modul>/find z { "<modul>": { "parameters": { "page", "limit" } } }, odpowiedz {"<modul>": {"0": {"<rekord>": {...}}, "parameters": {...}}, "status": {"code": "OK"}}.
// Moduly: contractors, goods, invoices.
// NIEZWERYFIKOWANE na zywym koncie: nazwy pol goods (code, unit, netto, count) oraz invoices (total, alreadypaid, paymentdate, contractor_detail),
// naglowki accessKey/secretKey/appKey, limit `limit` (przyjeto 100).
export const WFIRMA_READ_API_VERSION = 'wfirma-api2/2026-12-12 (doc.wfirma.pl)';
export interface WfirmaReadOptions { accessKey: string; secretKey: string; appKey: string; companyId?: string; fetch: FetchLike; retry?: RetryDeps }

function inner(v: unknown): Record<string, unknown> {
  const vals = Object.values(asRec(v));
  return vals.length === 1 && typeof vals[0] === 'object' && vals[0] !== null ? asRec(vals[0]) : asRec(v);
}

export class WfirmaReader implements ErpReadPort {
  readonly name = 'wfirma';
  private skipped: Skipped[] = [];
  constructor(private readonly o: WfirmaReadOptions) {}

  private async find(mod: string, page: number): Promise<Record<string, unknown>[]> {
    const url = new URL(`/${mod}/find`, assertSafeBaseUrl('https://api2.wfirma.pl', ['wfirma.pl']));
    url.searchParams.set('inputFormat', 'json');
    url.searchParams.set('outputFormat', 'json');
    if (this.o.companyId && /^\d{1,12}$/.test(this.o.companyId)) url.searchParams.set('company_id', this.o.companyId);
    const headers = { accessKey: this.o.accessKey, secretKey: this.o.secretKey, appKey: this.o.appKey, Accept: 'application/json' };
    const root = asRec(await readRetry(() => erpPostJson(this.o.fetch, url, headers, { [mod]: { parameters: { page, limit: ERP_READ_PAGE_SIZE } } }), this.o.retry));
    const code = str(asRec(root['status'])['code']);
    if (code !== 'OK') throw new ErpAdapterError(`wFirma zwrocila status ${/^[A-Z _]{1,64}$/.test(code) ? code : 'inny niz OK'}`);
    const out: Record<string, unknown>[] = [];
    for (const [ik, iv] of Object.entries(asRec(root[mod]))) if (/^\d+$/.test(ik)) out.push(inner(iv));
    return out;
  }

  async contractors(page: number): Promise<ErpPage<ErpContractor>> {
    assertPage(page);
    const raw = await this.find('contractors', page);
    const out: ErpContractor[] = [];
    for (const r of raw) {
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('kontrahent bez id');
        out.push({ externalId: id, name: str(r['name']).slice(0, 200), nipHash: nipHash(r['nip']), country: str(r['country']) || null, email: str(r['email']) || null, taint: 'untrusted' });
      } catch (e) { skip(this.skipped, 'contractor', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  async products(page: number): Promise<ErpPage<ErpProduct>> {
    assertPage(page);
    const raw = await this.find('goods', page);
    const out: ErpProduct[] = [];
    for (const r of raw) {
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('towar bez id');
        const net = str(r['netto']);
        const count = str(r['count']);
        out.push({ externalId: id, sku: sku64(str(r['code']) || id), name: str(r['name']).slice(0, 200), unit: str(r['unit']) || 'szt', priceNetMinor: net ? toMinor(net) : null, currency: 'PLN', stockQty: count ? toQty(count) : null, active: str(r['disabled']) !== '1', taint: 'untrusted' });
      } catch (e) { skip(this.skipped, 'product', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  async balances(asOf: string): Promise<ErpBalance[]> {
    const day = isoDay(asOf);
    const rows: BalanceRow[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const raw = await this.find('invoices', page);
      for (const r of raw) {
        try {
          const issued = str(r['date']).slice(0, 10);
          if (issued && issued > day) continue;
          const c = asRec(r['contractor']);
          const key = str(c['id']) || str(asRec(r['contractor_detail'])['nip']) || str(r['contractor_name']);
          if (!key) throw new ErpAdapterError('faktura bez kontrahenta');
          rows.push({ key, name: (str(asRec(r['contractor_detail'])['name']) || str(r['contractor_name'])).slice(0, 200), nipHash: nipHash(asRec(r['contractor_detail'])['nip'] ?? c['nip']), currency: str(r['currency']) || 'PLN', remaining: remainingMinor(r['total'], r['alreadypaid']), due: str(r['paymentdate']).slice(0, 10) || null });
        } catch (e) { skip(this.skipped, 'balance', str(r['fullnumber']) || str(r['id']), e); }
      }
      if (raw.length < ERP_READ_PAGE_SIZE) break;
    }
    return aggregateBalances(rows, day);
  }

  drainSkipped(): Skipped[] {
    const out = this.skipped;
    this.skipped = [];
    return out;
  }
}
