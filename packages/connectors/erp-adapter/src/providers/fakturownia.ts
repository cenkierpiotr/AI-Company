import type { ErpAdapter, SkippedRecord } from '../adapter.js';
import { GoodsReceiptSchema, PurchaseOrderSchema, type GoodsReceipt, type PurchaseOrder } from '../types.js';
import { ErpAdapterError, MAX_PAGES, docNo, asRec, assertSafeBaseUrl, erpGetJson, isoDay, items, nipHash, sku64, str, toMinor, toQty, type FetchLike } from '../http.js';

// Fakturownia REST: Authorization: Bearer <token>, host <subdomena>.fakturownia.pl.
// PO = faktury kosztowe (income=no). GR = dokumenty magazynowe PZ. Na kosztowych pola seller_*/buyer_* sa zamienione.
// Zweryfikowane z github.com/fakturownia/api (README): Bearer, page/per_page (max 100), period=more + date_from/date_to, income=no,
// include_positions=true, pola faktury (number, issue_date, currency, buyer_tax_no, oid, positions[].code/quantity/quantity_unit/price_net),
// na kosztowych dane dostawcy sa w buyer_* (seller_* trafia do sekcji Nabywca), POST dokumentu magazynowego (kind, issue_date, warehouse_actions[]).
// NIEZWERYFIKOWANE: odpowiedz GET /warehouse_documents.json (filtr kind=pz, pole oid, invoice_numbers, product_code/quantity_unit w akcjach;
// dokumentacja podaje tylko pola wysylane przy POST i powiazanie przez invoice_ids), limity zapytan i kody bledow poza 422.
// Powiazanie PZ z PO: pole `oid`, a gdy brak, pierwszy numer z `invoice_numbers`.
export interface FakturowniaOptions { subdomain: string; token: string; fetch: FetchLike }

async function pages(o: FakturowniaOptions, path: string, params: Record<string, string>): Promise<unknown[]> {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(o.subdomain)) throw new ErpAdapterError('niepoprawna subdomena Fakturowni');
  const out: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL(path, assertSafeBaseUrl(`https://${o.subdomain}.fakturownia.pl`, ['fakturownia.pl']));
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('page', String(page));
    url.searchParams.set('per_page', '100');
    const batch = items(await erpGetJson(o.fetch, url, { Authorization: `Bearer ${o.token}`, Accept: 'application/json' }));
    if (batch.length === 0) break;
    out.push(...batch);
  }
  return out;
}

export class FakturowniaAdapter implements ErpAdapter {
  readonly name = 'fakturownia';
  private skipped: SkippedRecord[] = [];
  constructor(private readonly o: FakturowniaOptions) {}

  /** Blad pojedynczego dokumentu nie przerywa listowania: trafia tu, a pipeline wpisuje go do failures raportu. */
  private _skip(kind: SkippedRecord['kind'], rec: Record<string, unknown>, err: unknown): void {
    const externalId = docNo(str(rec['number'])) || str(rec['id']) || undefined;
    const raw = err instanceof Error ? err.message : 'nieznany blad';
    this.skipped.push({ kind, ...(externalId ? { externalId } : {}), message: raw.slice(0, 300) });
  }

  drainSkipped(): SkippedRecord[] {
    const out = this.skipped;
    this.skipped = [];
    return out;
  }

  async listPurchaseOrders(since: string): Promise<PurchaseOrder[]> {
    const from = isoDay(since);
    const docs = await pages(this.o, '/invoices.json', { income: 'no', include_positions: 'true', period: 'more', date_from: from, date_to: '9999-12-31' });
    const out: PurchaseOrder[] = [];
    this.skipped = [];
    for (const d of docs) {
      const r = asRec(d);
      try {
      if (str(r['currency']) !== 'PLN') continue;
      const orderDate = isoDay(r['issue_date']);
      if (orderDate < from) continue;
      const lines = items(r['positions']).map((p, i) => {
        const x = asRec(p);
        return { lineNo: i + 1, sku: sku64(str(x['code']) || str(x['product_id'])), qty: toQty(x['quantity']), unit: str(x['quantity_unit']) || 'szt', unitPriceMinor: toMinor(x['price_net']) };
      });
      out.push(PurchaseOrderSchema.parse({ poNumber: docNo(str(r['number'])), supplierNipHash: nipHash(r['buyer_tax_no']), orderDate, currency: 'PLN', lines }));
      } catch (err) {
        this._skip('purchase_order', r, err);
      }
    }
    return out;
  }

  async listGoodsReceipts(since: string): Promise<GoodsReceipt[]> {
    const from = isoDay(since);
    const docs = await pages(this.o, '/warehouse_documents.json', { kind: 'pz', date_from: from });
    const out: GoodsReceipt[] = [];
    this.skipped = [];
    for (const d of docs) {
      const r = asRec(d);
      try {
      const receiptDate = isoDay(r['issue_date']);
      if (receiptDate < from) continue;
      const grNumber = docNo(str(r['number']));
      const poNumber = docNo(str(r['oid']) || str(items(r['invoice_numbers'])[0]));
      if (!poNumber) throw new ErpAdapterError(`dokument ${grNumber} nie ma powiazanego zamowienia`);
      const lines = items(r['warehouse_actions']).map((a, i) => {
        const x = asRec(a);
        return { lineNo: i + 1, sku: sku64(str(x['product_code']) || str(x['product_id']) || str(x['product_name'])), qty: toQty(x['quantity']), unit: str(x['quantity_unit']) || 'szt' };
      });
      out.push(GoodsReceiptSchema.parse({ grNumber, poNumber, receiptDate, erpDocType: 'PZ', lines }));
      } catch (err) {
        this._skip('goods_receipt', r, err);
      }
    }
    return out;
  }
}
