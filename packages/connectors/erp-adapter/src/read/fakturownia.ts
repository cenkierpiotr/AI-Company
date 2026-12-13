import { ErpAdapterError, MAX_PAGES, asRec, assertSafeBaseUrl, erpGetJson, isoDay, items, nipHash, sku64, str, toMinor, toQty, type FetchLike } from '../http.js';
import type { RetryDeps } from '../pipeline/retry.js';
import { aggregateBalances, assertPage, readRetry, remainingMinor, skip, toPage, type BalanceRow, type Skipped } from './common.js';
import { ERP_READ_PAGE_SIZE, type ErpBalance, type ErpContractor, type ErpPage, type ErpProduct, type ErpReadPort } from './types.js';

// Fakturownia REST (odczyt). Zrodlo: https://github.com/fakturownia/api (README.md, odczyt 2026-12-12).
// Bearer w naglowku Authorization; page od 1, per_page max 100; /clients.json, /products.json, /invoices.json.
// Pola klienta: name, tax_no, country, email, id; pola produktu: name, code, price_net, currency, stock_level, quantity_unit, disabled;
// pola faktury: number, price_gross, paid ("0,00" lub liczba), payment_to, status, currency, buyer_name, buyer_tax_no, client_id.
// NIEZWERYFIKOWANE na zywym koncie: kody limitow (429), dokladny format `paid`, to czy lista /clients.json zwraca pole `disabled`.
export const FAKTUROWNIA_READ_API_VERSION = 'fakturownia-rest/2026-12-12 (README github.com/fakturownia/api)';
export interface FakturowniaReadOptions { subdomain: string; token: string; fetch: FetchLike; retry?: RetryDeps }

export class FakturowniaReader implements ErpReadPort {
  readonly name = 'fakturownia';
  private skipped: Skipped[] = [];
  constructor(private readonly o: FakturowniaReadOptions) {}

  private async get(path: string, params: Record<string, string>): Promise<unknown[]> {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(this.o.subdomain)) throw new ErpAdapterError('niepoprawna subdomena Fakturowni');
    const url = new URL(path, assertSafeBaseUrl(`https://${this.o.subdomain}.fakturownia.pl`, ['fakturownia.pl']));
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('per_page', String(ERP_READ_PAGE_SIZE));
    return items(await readRetry(() => erpGetJson(this.o.fetch, url, { Authorization: `Bearer ${this.o.token}`, Accept: 'application/json' }), this.o.retry));
  }

  async contractors(page: number): Promise<ErpPage<ErpContractor>> {
    assertPage(page);
    const raw = await this.get('/clients.json', { page: String(page) });
    const out: ErpContractor[] = [];
    for (const d of raw) {
      const r = asRec(d);
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('kontrahent bez id');
        out.push({ externalId: id, name: str(r['name']).slice(0, 200), nipHash: nipHash(r['tax_no']), country: str(r['country']) || null, email: str(r['email']) || null, taint: 'untrusted' });
      } catch (e) { skip(this.skipped, 'contractor', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  async products(page: number): Promise<ErpPage<ErpProduct>> {
    assertPage(page);
    const raw = await this.get('/products.json', { page: String(page) });
    const out: ErpProduct[] = [];
    for (const d of raw) {
      const r = asRec(d);
      try {
        const id = str(r['id']);
        if (!id) throw new ErpAdapterError('towar bez id');
        const net = str(r['price_net']);
        const stock = str(r['stock_level']);
        out.push({
          externalId: id,
          sku: sku64(str(r['code']) || id),
          name: str(r['name']).slice(0, 200),
          unit: str(r['quantity_unit']) || 'szt',
          priceNetMinor: net ? toMinor(net) : null,
          currency: str(r['currency']) || 'PLN',
          stockQty: stock && str(r['limited']) !== '0' ? toQty(stock) : null,
          active: str(r['disabled']) !== '1',
          taint: 'untrusted',
        });
      } catch (e) { skip(this.skipped, 'product', str(r['id']), e); }
    }
    return toPage(out, raw.length, page, ERP_READ_PAGE_SIZE);
  }

  /** Salda z faktur sprzedazy (income domyslnie) wystawionych do `asOf`; pozostalo = price_gross - paid. */
  async balances(asOf: string): Promise<ErpBalance[]> {
    const day = isoDay(asOf);
    const rows: BalanceRow[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const raw = await this.get('/invoices.json', { page: String(page), period: 'more', date_from: '1970-01-01', date_to: day });
      for (const d of raw) {
        const r = asRec(d);
        try {
          if (str(r['status']) === 'paid') continue;
          const key = str(r['client_id']) || str(r['buyer_tax_no']) || str(r['buyer_name']);
          if (!key) throw new ErpAdapterError('faktura bez kontrahenta');
          rows.push({ key, name: str(r['buyer_name']).slice(0, 200), nipHash: nipHash(r['buyer_tax_no']), currency: str(r['currency']) || 'PLN', remaining: remainingMinor(r['price_gross'], r['paid']), due: str(r['payment_to']).slice(0, 10) || null });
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
