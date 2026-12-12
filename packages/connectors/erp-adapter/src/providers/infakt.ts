import type { ErpAdapter, SkippedRecord } from '../adapter.js';
import { PurchaseOrderSchema, type GoodsReceipt, type PurchaseOrder } from '../types.js';
import { MAX_PAGES, docNo, asRec, assertSafeBaseUrl, erpGetJson, isoDay, items, nipHash, sku64, str, toQty, type FetchLike } from '../http.js';

// inFakt API v3: naglowek X-inFakt-ApiKey, host api.infakt.pl, sciezki /api/v3/... (alias /v3/...). PO = koszty (/costs.json, offset/limit).
// Zweryfikowane sondowaniem zywego API bez klucza: host, prefiks /api/v3, rozpoznawanie naglowka X-inFakt-ApiKey (401 'Musisz podac klucz API'
// vs 'Klucz API ... nieprawidlowy'), istnienie /costs.json (403 bez uprawnien). Dokumentacja docs.infakt.pl jest za captcha (403 dla klientow
// automatycznych), wiec nazwy pol kosztu (entities, invoice_date, number, seller_tax_code, services[].net_price w groszach, quantity, unit),
// limity i wlasciwy klucz listy sa NIEZWERYFIKOWANE. Paginacja `limit`/`offset` (domyslnie 10, max 100) potwierdzona w oficjalnym repo
// github.com/infakt/infakt-mcp (README, uwagi dla agentow: listy uzywaja limit i offset).
// inFakt nie ma dokumentow PZ: listGoodsReceipts zwraca [].
export interface InfaktOptions { apiKey: string; fetch: FetchLike }

export class InfaktAdapter implements ErpAdapter {
  readonly name = 'infakt';
  private skipped: SkippedRecord[] = [];
  constructor(private readonly o: InfaktOptions) {}

  drainSkipped(): SkippedRecord[] {
    const out = this.skipped;
    this.skipped = [];
    return out;
  }

  async listPurchaseOrders(since: string): Promise<PurchaseOrder[]> {
    const from = isoDay(since);
    const out: PurchaseOrder[] = [];
    this.skipped = [];
    for (let n = 0; n < MAX_PAGES; n++) {
      const url = new URL('/api/v3/costs.json', assertSafeBaseUrl('https://api.infakt.pl', ['infakt.pl']));
      url.searchParams.set('offset', String(n * 100));
      url.searchParams.set('limit', '100');
      const batch = items(asRec(await erpGetJson(this.o.fetch, url, { 'X-inFakt-ApiKey': this.o.apiKey, Accept: 'application/json' }))['entities']);
      if (batch.length === 0) break;
      for (const b of batch) {
        const r = asRec(b);
        try {
        const orderDate = isoDay(r['invoice_date']);
        if (orderDate < from) continue;
        const lines = items(r['services']).map((s, i) => {
          const x = asRec(s);
          const net = Number(x['net_price']);
          if (!Number.isInteger(net) || net < 0) throw new Error('niepoprawna cena inFakt');
          return { lineNo: i + 1, sku: sku64(str(x['name'])), qty: toQty(x['quantity']), unit: str(x['unit']) || 'szt', unitPriceMinor: net };
        });
        out.push(PurchaseOrderSchema.parse({ poNumber: docNo(str(r['number'])), supplierNipHash: nipHash(r['seller_tax_code']), orderDate, currency: 'PLN', lines }));
        } catch (err) {
          const externalId = docNo(str(r['number'])) || str(r['id']) || undefined;
          this.skipped.push({ kind: 'purchase_order', ...(externalId ? { externalId } : {}), message: (err instanceof Error ? err.message : 'nieznany blad').slice(0, 300) });
        }
      }
      if (batch.length < 100) break; // ostatnia strona (limit 100 = maksimum wg oficjalnego opisu infakt-mcp)
    }
    return out;
  }

  listGoodsReceipts(): Promise<GoodsReceipt[]> {
    return Promise.resolve([]);
  }
}
