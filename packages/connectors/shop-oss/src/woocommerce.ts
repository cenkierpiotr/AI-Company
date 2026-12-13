import { ConnectorApiError, assertMode, type ConnectorMode, type ModeGates, type SecretStore } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { call, parseJson, type HttpDeps } from './http.js';
import { oauth1Params } from './oauth1.js';
import { InMemoryIdempotencyStore, parseMinor, type IdempotencyStore, type ShopOrder, type ShopPort, type ShopStatus, type WriteOp, type WriteResult } from './types.js';

export const WOO_API_VERSION = 'wc/v3';
export const WOO_DOCS_URL = 'https://woocommerce.github.io/woocommerce-rest-api-docs/';
const PER_PAGE = 100;
const MAX_PAGES = 50;

export interface WooConfig {
  /** Np. https://sklep.example (bez /wp-json). */
  baseUrl: string;
  /** Nazwy sekretow w SecretStore (nie wartosci). */
  keySecret: string;
  secretSecret: string;
  mode: ConnectorMode;
  gates?: ModeGates;
  now?: () => Date;
  nonce?: () => string;
  idempotency?: IdempotencyStore;
}

interface WooLine { sku?: string; name?: string; quantity?: number; price?: number | string; total?: string; total_tax?: string }
interface WooOrder {
  id: number; number?: string; status: string; date_created_gmt?: string; currency?: string; total?: string;
  billing?: { email?: string }; line_items?: WooLine[];
}

const KNOWN = new Set(['pending', 'processing', 'on-hold', 'completed', 'cancelled', 'refunded', 'failed']);
export function wooStatusIn(s: string): ShopStatus {
  if (!KNOWN.has(s)) return 'unknown';
  return s === 'on-hold' ? 'on_hold' : (s as ShopStatus);
}
export function wooStatusOut(s: ShopStatus): string {
  if (s === 'unknown') throw new Error('nie mozna ustawic statusu unknown');
  return s === 'on_hold' ? 'on-hold' : s;
}

export class WooCommerceConnector implements ShopPort {
  readonly name = 'shop-oss';
  private readonly idem: IdempotencyStore;
  constructor(private readonly deps: HttpDeps, private readonly secrets: SecretStore, private readonly cfg: WooConfig) {
    this.idem = cfg.idempotency ?? new InMemoryIdempotencyStore();
  }

  private async req(method: 'GET' | 'PUT', path: string, query: Record<string, string>, body?: unknown, what = 'zadanie') {
    const key = (await this.secrets.get(this.cfg.keySecret)).toString('utf8');
    const secret = (await this.secrets.get(this.cfg.secretSecret)).toString('utf8');
    const base = new URL(this.cfg.baseUrl);
    const full = `/wp-json/${WOO_API_VERSION}${path}`;
    const headers: Record<string, string> = { accept: 'application/json', 'x-acos-api-version': WOO_API_VERSION };
    let q = { ...query };
    if (base.protocol === 'https:') {
      headers.authorization = 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64');
    } else {
      q = {
        ...q,
        ...oauth1Params({
          method, url: `${base.origin}${full}`, query, consumerKey: key, consumerSecret: secret,
          nonce: (this.cfg.nonce ?? (() => Math.random().toString(36).slice(2)))(),
          // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
          timestamp: Math.floor((this.cfg.now ?? (() => new Date()))().getTime() / 1000),
        }),
      };
    }
    const qs = new URLSearchParams(q).toString();
    const r: { method: 'GET' | 'PUT'; path: string; headers: Record<string, string>; body?: string } = {
      method, path: qs ? `${full}?${qs}` : full, headers,
    };
    if (body !== undefined) { r.body = JSON.stringify(body); headers['content-type'] = 'application/json'; }
    return call(this.deps, 'woocommerce', what, r);
  }

  private map(o: WooOrder): ShopOrder {
    return {
      platform: 'woocommerce', id: String(o.id), number: o.number ?? String(o.id), status: wooStatusIn(o.status),
      createdAt: o.date_created_gmt ? `${o.date_created_gmt}Z` : '', currency: o.currency ?? null,
      totalMinor: parseMinor(o.total), buyerEmail: o.billing?.email || null,
      lines: (o.line_items ?? []).map((l) => ({
        sku: l.sku ? l.sku : null, name: l.name ?? '', quantity: l.quantity ?? 0, unitPriceMinor: parseMinor(l.price),
      })),
      taint: 'untrusted',
    };
  }

  async listOrders(since: Date): Promise<ShopOrder[]> {
    assertMode('in', 'read');
    const out: ShopOrder[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.req('GET', '/orders', {
        after: since.toISOString().replace(/\.\d{3}Z$/, ''), orderby: 'date', order: 'asc', per_page: String(PER_PAGE), page: String(page),
      }, undefined, 'lista zamowien');
      const rows = parseJson<WooOrder[]>(res.body);
      out.push(...rows.map((o) => this.map(o)));
      const totalPages = Number(Object.entries(res.headers).find(([k]) => k.toLowerCase() === 'x-wp-totalpages')?.[1] ?? '1');
      if (rows.length === 0 || page >= totalPages) break;
    }
    return out;
  }

  async getOrder(id: string): Promise<ShopOrder> {
    assertMode('in', 'read');
    const res = await this.req('GET', `/orders/${encodeURIComponent(id)}`, {}, undefined, 'zamowienie');
    return this.map(parseJson<WooOrder>(res.body));
  }

  private gate(op: WriteOp, plan: { method: string; path: string }): WriteResult | null {
    assertMode('out', this.cfg.mode, this.cfg.gates);
    if (this.cfg.mode === 'draft') return { outcome: 'draft', plan };
    if (!op.decisionRef) throw new Error('tryb execute wymaga decisionRef');
    if (this.idem.has(op.idempotencyKey)) return { outcome: 'duplicate' };
    return null;
  }

  async updateOrderStatus(id: string, status: ShopStatus, op: WriteOp): Promise<WriteResult> {
    const path = `/orders/${encodeURIComponent(id)}`;
    const g = this.gate(op, { method: 'PUT', path });
    if (g) return g;
    const cur = await this.getOrder(id);
    if (cur.status === status) { this.idem.add(op.idempotencyKey); return { outcome: 'noop' }; }
    await this.req('PUT', path, {}, { status: wooStatusOut(status) }, 'zmiana statusu');
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }

  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty musi byc liczba calkowita >= 0');
    const g = this.gate(op, { method: 'PUT', path: '/products/{id}' });
    if (g) return g;
    const found = await this.req('GET', '/products', { sku }, undefined, 'szukanie produktu');
    const rows = parseJson<{ id: number; stock_quantity: number | null; manage_stock: boolean }[]>(found.body);
    const p = rows[0];
    if (!p) throw new ConnectorApiError(createError({ code: 'NOT_FOUND', message: 'woocommerce produkt o podanym SKU nie istnieje', correlation_id: this.deps.correlationId() }));
    if (p.manage_stock && p.stock_quantity === qty) { this.idem.add(op.idempotencyKey); return { outcome: 'noop' }; }
    // Wartosc bezwzgledna (nie przyrost): powtorzenie nie zmienia wyniku.
    await this.req('PUT', `/products/${p.id}`, {}, { manage_stock: true, stock_quantity: qty }, 'zmiana stanu');
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }
}
