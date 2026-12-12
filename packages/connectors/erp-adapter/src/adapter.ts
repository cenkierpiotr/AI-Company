import type { GoodsReceipt, PurchaseOrder } from './types.js';

/**
 * Port ERP: WYLACZNIE odczyt (konektor `in`, mode `read`). Interfejs celowo nie ma zadnej metody zapisujacej;
 * pilnuje tego test typu (erp-adapter.contract.test.ts) i `assertReadOnlyAdapter`.
 * `since` to data/czas ISO 8601; adapter zwraca rekordy zmienione od tej chwili (wlacznie).
 */
/** Dokument pominiety przez adapter z powodu bledu (np. cena brutto, brak zamowienia); pipeline raportuje go w failures. */
export interface SkippedRecord {
  kind: 'purchase_order' | 'goods_receipt';
  externalId?: string;
  message: string;
}

export interface ErpAdapter {
  readonly name: string;
  listPurchaseOrders(since: string): Promise<PurchaseOrder[]>;
  listGoodsReceipts(since: string): Promise<GoodsReceipt[]>;
  /** Opcjonalne: zwraca i czysci dokumenty pominiete w ostatnim list*. */
  drainSkipped?(): SkippedRecord[];
}

/** Nazwy metod, ktore jednoznacznie oznaczaja zapis; adapter ich nie moze miec. */
export const WRITE_METHOD_PATTERN = /^(create|add|insert|update|upsert|patch|put|post|delete|remove|cancel|set|write|save|send|submit|approve|book|pay|import)/i;

/** Rzuca, gdy obiekt ma (takze w prototypie) metode o nazwie sugerujacej zapis lub brakuje wymaganych metod odczytu. */
export function assertReadOnlyAdapter(adapter: object): void {
  const names = new Set<string>();
  for (let o: object | null = adapter; o && o !== Object.prototype; o = Object.getPrototypeOf(o) as object | null) {
    for (const n of Object.getOwnPropertyNames(o)) {
      if (n === 'constructor') continue;
      if (typeof (adapter as Record<string, unknown>)[n] === 'function') names.add(n);
    }
  }
  const bad = [...names].filter((n) => WRITE_METHOD_PATTERN.test(n));
  if (bad.length > 0) throw new Error(`ErpAdapter jest tylko do odczytu, znaleziono metody zapisu: ${bad.join(', ')}`);
  for (const required of ['listPurchaseOrders', 'listGoodsReceipts']) {
    if (!names.has(required)) throw new Error(`ErpAdapter nie ma wymaganej metody ${required}`);
  }
  const extra = [...names].filter((n) => !['listPurchaseOrders', 'listGoodsReceipts', 'drainSkipped'].includes(n) && !n.startsWith('_'));
  if (extra.length > 0) throw new Error(`ErpAdapter ma metody spoza kontraktu odczytu: ${extra.join(', ')}`);
}
