import { ErpAdapterError, MAX_PAGES, asRec, assertSafeBaseUrl, erpGetJson, isoDay, items, nipHash, sku64, str, toQty, type FetchLike } from '../http.js';
import type { RetryDeps } from '../pipeline/retry.js';
import { aggregateBalances, assertPage, readRetry, skip, toPage, type BalanceRow, type Skipped } from './common.js';
import { ERP_READ_PAGE_SIZE, type ErpBalance, type ErpContractor, type ErpPage, type ErpProduct, type ErpReadPort } from './types.js';

// inFakt API v3 (odczyt): naglowek X-inFakt-ApiKey, host api.infakt.pl, /api/v3/clients.json, /products.json, /invoices.json, limit/offset (max 100).
// Zrodlo paginacji: github.com/infakt/infakt-mcp (README; odczyt 2026-12-12). Dokumentacja docs.infakt.pl jest za captcha (403 dla klientow
// automatycznych), wiec WSZYSTKIE nazwy pol ponizej sa NIEZWERYFIKOWANE: client (id, company_name, nip, country, email), product (id, name, unit, net_price w groszach, ...),
// invoice (gross_price i paid_price w groszach, payment_date, client_id, client_company_name, client_nip, status). Klucz listy: `entities`.
export const INFAKT_READ_API_VERSION = 'infakt-api/v3 (2026-12-12)';
export interface InfaktReadOptions { apiKey: string; fetch: FetchLike; retry?: RetryDeps }

export class InfaktReader implements ErpReadPort {
  readonly name = 'infakt';
  private skipped: Skipped[] = [];
  constructor(private readonly o: InfaktReadOptions) {}

  private async list(path: string, page: number, extra: Record<string, string> = {}): Promise<unknown[]> {
    const url = new URL(path, assertSafeBaseUrl('https://api.infakt.pl', ['infakt.pl']));
    url.searchParams.set('offset', String((page - 1) * ERP_READ_PAGE_SIZE));
    url.searchParams.set('limit', String(ERP_READ_PAGE_SIZE));
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    const body = await readRetry(() => erpGetJson(this.o.fetch, url, { 'X-inFakt-ApiKey': this.o.apiKey, Accept: 'application/json' }), this.o.retry);
    return items(asRec(body)['entities']);
  }

  private minor(v: unknown): number {
    const n = Number(v);
    if (!Number.isInteger(n)) throw new ErpAdapterError('niepoprawna kwota inFakt (oczekiwano groszy)');
    return n;
  }

  async contractors(page: number): Promise<ErpPage<ErpContractor>> {
    assertPage(page);
    const raw = await this.list('/api/v3/clients.json', page);
    const out: ErpContractor[] = [];
    for (const d of raw) {
      const r = asRec(d);
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('kontrahent bez id');
        out.push({ externalId: id, name: (str(r['company_name']) || `${str(r['first_name'])} ${str(r['last_name'])}`.trim()).slice(0, 200), nipHash: nipHash(r['nip']), country: str(r['country']) || null, email: str(r['email']) || null, taint: 'untrusted' });
      } catch (e) { skip(this.skipped, 'contractor', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  async products(page: number): Promise<ErpPage<ErpProduct>> {
    assertPage(page);
    const raw = await this.list('/api/v3/products.json', page);
    const out: ErpProduct[] = [];
    for (const d of raw) {
      const r = asRec(d);
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('towar bez id');
        const net = str(r['net_price']);
        const stock = str(r['quantity']);
        out.push({ externalId: id, sku: sku64(str(r['symbol']) || str(r['name']) || id), name: str(r['name']).slice(0, 200), unit: str(r['unit']) || 'szt', priceNetMinor: net ? this.minor(net) : null, currency: 'PLN', stockQty: stock ? toQty(stock) : null, active: true, taint: 'untrusted' });
      } catch (e) { skip(this.skipped, 'product', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  async balances(asOf: string): Promise<ErpBalance[]> {
    const day = isoDay(asOf);
    const rows: BalanceRow[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const raw = await this.list('/api/v3/invoices.json', page);
      for (const d of raw) {
        const r = asRec(d);
        try {
          const issued = str(r['invoice_date']).slice(0, 10);
          if (issued && issued > day) continue;
          const key = str(r['client_id']) || str(r['client_nip']) || str(r['client_company_name']);
          if (!key) throw new ErpAdapterError('faktura bez kontrahenta');
          const remaining = Math.max(0, this.minor(r['gross_price']) - this.minor(r['paid_price'] ?? 0));
          rows.push({ key, name: str(r['client_company_name']).slice(0, 200), nipHash: nipHash(r['client_nip']), currency: str(r['currency']) || 'PLN', remaining, due: str(r['payment_date']).slice(0, 10) || null });
        } catch (e) { skip(this.skipped, 'balance', str(r['number']) || str(r['id']), e); }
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
