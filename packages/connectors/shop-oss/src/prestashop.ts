import { ConnectorApiError, assertMode, type ConnectorMode, type ModeGates, type SecretStore } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { call, parseJson, type HttpDeps } from './http.js';
import { InMemoryIdempotencyStore, parseMinor, type IdempotencyStore, type ShopOrder, type ShopPort, type ShopStatus, type WriteOp, type WriteResult } from './types.js';

export const PRESTA_API_VERSION = 'webservice/1.7-9.x';
export const PRESTA_DOCS_URL = 'https://devdocs.prestashop-project.org/9/webservice/';
const PAGE = 100;
const MAX_PAGES = 50;

export interface PrestaConfig {
  /** Np. https://sklep.example (bez /api). */
  baseUrl: string;
  /** Nazwa sekretu z kluczem webservice. */
  keySecret: string;
  /** Mapowanie statusow ACOS na id stanow zamowien sklepu (konfigurowalne w PrestaShop, brak stalych). */
  stateMap: Partial<Record<ShopStatus, number>>;
  mode: ConnectorMode;
  gates?: ModeGates;
  idempotency?: IdempotencyStore;
}

interface PsRow { product_reference?: string; product_name?: string; product_quantity?: number | string; unit_price_tax_incl?: string }
interface PsOrder {
  id: number | string; reference?: string; current_state?: number | string; date_add?: string; total_paid_tax_incl?: string;
  id_currency?: number | string; associations?: { order_rows?: PsRow[] };
}

const xmlEsc = (s: string): string => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c] as string);

export class PrestaShopConnector implements ShopPort {
  readonly name = 'shop-oss';
  private readonly idem: IdempotencyStore;
  constructor(private readonly deps: HttpDeps, private readonly secrets: SecretStore, private readonly cfg: PrestaConfig) {
    this.idem = cfg.idempotency ?? new InMemoryIdempotencyStore();
  }

  private async req(method: 'GET' | 'PUT' | 'POST', path: string, body?: string, what = 'zadanie') {
    const key = (await this.secrets.get(this.cfg.keySecret)).toString('utf8');
    const headers: Record<string, string> = {
      // Klucz webservice jako nazwa uzytkownika Basic, puste haslo.
      authorization: 'Basic ' + Buffer.from(`${key}:`).toString('base64'),
      accept: 'application/json',
    };
    const r: { method: 'GET' | 'PUT' | 'POST'; path: string; headers: Record<string, string>; body?: string } = { method, path, headers };
    if (body !== undefined) { r.body = body; headers['content-type'] = 'application/xml'; }
    return call(this.deps, 'prestashop', what, r as never);
  }

  private statusIn(state: number | string | undefined): ShopStatus {
    const n = Number(state);
    for (const [k, v] of Object.entries(this.cfg.stateMap)) if (v === n) return k as ShopStatus;
    return 'unknown';
  }

  private map(o: PsOrder): ShopOrder {
    return {
      platform: 'prestashop', id: String(o.id), number: o.reference ?? String(o.id), status: this.statusIn(o.current_state),
      createdAt: o.date_add ? o.date_add.replace(' ', 'T') : '', currency: null, // waluta: id_currency, rozwiazywane osobnym zasobem (poza zakresem)
      totalMinor: parseMinor(o.total_paid_tax_incl), buyerEmail: null, // email wymaga GET /customers/{id}
      lines: (o.associations?.order_rows ?? []).map((l) => ({
        sku: l.product_reference ? l.product_reference : null, name: l.product_name ?? '',
        quantity: Number(l.product_quantity ?? 0), unitPriceMinor: parseMinor(l.unit_price_tax_incl),
      })),
      taint: 'untrusted',
    };
  }

  /** Pusta lista w JSON to `[]`, a nie obiekt. */
  private rows(body: string): PsOrder[] {
    const j = parseJson<{ orders?: PsOrder[] } | unknown[]>(body);
    return Array.isArray(j) ? [] : (j.orders ?? []);
  }

  async listOrders(since: Date): Promise<ShopOrder[]> {
    assertMode('in', 'read');
    const from = since.toISOString().slice(0, 19).replace('T', ' ');
    const to = '2999-12-31 23:59:59';
    const out: ShopOrder[] = [];
    for (let p = 0; p < MAX_PAGES; p++) {
      const path = `/api/orders?output_format=JSON&display=full&date=1&filter[date_add]=[${from},${to}]&sort=[id_ASC]&limit=${p * PAGE},${PAGE}`;
      const rows = this.rows((await this.req('GET', path, undefined, 'lista zamowien')).body);
      out.push(...rows.map((o) => this.map(o)));
      if (rows.length < PAGE) break;
    }
    return out;
  }

  private async fetchOrder(id: string): Promise<PsOrder> {
    const res = await this.req('GET', `/api/orders/${encodeURIComponent(id)}?output_format=JSON`, undefined, 'zamowienie');
    const j = parseJson<{ order?: PsOrder }>(res.body);
    if (!j.order) throw new ConnectorApiError(createError({ code: 'NOT_FOUND', message: 'prestashop zamowienie nie istnieje', correlation_id: this.deps.correlationId() }));
    return j.order;
  }

  async getOrder(id: string): Promise<ShopOrder> {
    assertMode('in', 'read');
    return this.map(await this.fetchOrder(id));
  }

  private gate(op: WriteOp, plan: { method: string; path: string }): WriteResult | null {
    assertMode('out', this.cfg.mode, this.cfg.gates);
    if (this.cfg.mode === 'draft') return { outcome: 'draft', plan };
    if (!op.decisionRef) throw new Error('tryb execute wymaga decisionRef');
    if (this.idem.has(op.idempotencyKey)) return { outcome: 'duplicate' };
    return null;
  }

  async updateOrderStatus(id: string, status: ShopStatus, op: WriteOp): Promise<WriteResult> {
    const g = this.gate(op, { method: 'POST', path: '/api/order_histories' });
    if (g) return g;
    const target = this.cfg.stateMap[status];
    if (target === undefined) throw new Error(`brak mapowania statusu ${status} na id stanu sklepu`);
    // POST do order_histories dopisuje wpis przy kazdym wywolaniu, wiec najpierw sprawdzamy stan biezacy.
    const cur = await this.fetchOrder(id);
    if (Number(cur.current_state) === target) { this.idem.add(op.idempotencyKey); return { outcome: 'noop' }; }
    const xml = `<prestashop><order_history><id_order>${xmlEsc(id)}</id_order><id_order_state>${target}</id_order_state></order_history></prestashop>`;
    await this.req('POST', '/api/order_histories', xml, 'zmiana statusu');
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }

  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty musi byc liczba calkowita >= 0');
    const g = this.gate(op, { method: 'PUT', path: '/api/stock_availables/{id}' });
    if (g) return g;
    const prod = parseJson<{ products?: { id: number }[] } | unknown[]>(
      (await this.req('GET', `/api/products?output_format=JSON&display=[id]&filter[reference]=[${encodeURIComponent(sku)}]`, undefined, 'szukanie produktu')).body,
    );
    const pid = Array.isArray(prod) ? undefined : prod.products?.[0]?.id;
    if (pid === undefined) throw new ConnectorApiError(createError({ code: 'NOT_FOUND', message: 'prestashop produkt o podanym SKU nie istnieje', correlation_id: this.deps.correlationId() }));
    const st = parseJson<{ stock_availables?: { id: number; id_product: number | string; id_product_attribute: number | string; quantity: number | string; depends_on_stock: number | string; out_of_stock: number | string }[] } | unknown[]>(
      (await this.req('GET', `/api/stock_availables?output_format=JSON&display=full&filter[id_product]=[${pid}]&filter[id_product_attribute]=[0]`, undefined, 'stan magazynowy')).body,
    );
    const s = Array.isArray(st) ? undefined : st.stock_availables?.[0];
    if (!s) throw new ConnectorApiError(createError({ code: 'NOT_FOUND', message: 'prestashop brak rekordu stock_availables', correlation_id: this.deps.correlationId() }));
    if (Number(s.quantity) === qty) { this.idem.add(op.idempotencyKey); return { outcome: 'noop' }; }
    const xml = `<prestashop><stock_available><id>${s.id}</id><id_product>${s.id_product}</id_product><id_product_attribute>${s.id_product_attribute}</id_product_attribute><quantity>${qty}</quantity><depends_on_stock>${s.depends_on_stock}</depends_on_stock><out_of_stock>${s.out_of_stock}</out_of_stock></stock_available></prestashop>`;
    await this.req('PUT', `/api/stock_availables/${s.id}`, xml, 'zmiana stanu');
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }
}
