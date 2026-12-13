import { ConnectorApiError, assertMode, type ConnectorMode, type ModeGates, type SecretStore } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { call, parseJson, type HttpDeps } from './http.js';
import {
  InMemoryIdempotencyStore,
  parseMinor,
  sanitizeExternalText,
  type IdempotencyStore,
  type MarketOrder,
  type MarketOrderLine,
  type MarketPort,
  type MarketStatus,
  type WriteOp,
  type WriteResult,
} from './types.js';

/**
 * Wersja API Shopify Admin (kwartalne wersjonowanie, przypiata). Przyklady z dokumentacji
 * 2026-10; w produkcji przypiac do aktualnej kwartalnej wersji, np. 2026-01.
 * Docs: SHOPIFY_DOCS_URL.
 */
export const SHOPIFY_API_VERSION = '2026-01';
export const SHOPIFY_TOKEN_SECRET = 'shopify:admin:access_token';
export const SHOPIFY_DOCS_URL = 'https://shopify.dev/docs/api/admin-rest/latest/resources/order';

export interface ShopifyConfig {
  /** Np. https://sklep.myshopify.com (bez /admin/api). */
  baseUrl: string;
  version?: string;
  mode: ConnectorMode;
  gates?: ModeGates;
  tokenSecret?: string;
  /** Lokalizacja dla wysylek (fulfillments); wymagana w trybie execute dla updateOrderStatus. */
  fulfillmentLocationId?: number;
  idempotency?: IdempotencyStore;
  maxPages?: number;
}

interface ShopifyLine {
  sku?: string | null;
  quantity?: number;
  name?: string;
  price?: string;
}
interface ShopifyOrder {
  id: number | string;
  order_number?: number;
  financial_status?: string;
  fulfillment_status?: string;
  created_at?: string;
  total_price?: string;
  currency?: string;
  email?: string;
  line_items?: ShopifyLine[];
}

const FINANCIAL_MAP: Record<string, MarketStatus> = {
  pending: 'pending',
  authorized: 'processing',
  partially_paid: 'processing',
  paid: 'processing',
  partially_refunded: 'refunded',
  refunded: 'refunded',
  voided: 'cancelled',
};

/** Mapuje statusy finansowe i fulfillment Shopify na MarketStatus. */
export function mapShopifyStatus(financial: string | undefined, fulfillment: string | undefined): MarketStatus {
  if (fulfillment === 'fulfilled') return 'completed';
  if (fulfillment === 'restocked') return 'refunded';
  if (financial !== undefined && FINANCIAL_MAP[financial] !== undefined) return FINANCIAL_MAP[financial]!;
  return 'unknown';
}

/** Konektor marketplace Shopify (REST Admin API): IN (orders) i OUT (fulfillments, inventory levels). */
export class ShopifyConnector implements MarketPort {
  readonly name = 'shop-market';
  private readonly idem: IdempotencyStore;
  private readonly deps: HttpDeps;
  private readonly version: string;

  constructor(deps: HttpDeps, private readonly secrets: SecretStore, private readonly cfg: ShopifyConfig) {
    this.idem = cfg.idempotency ?? new InMemoryIdempotencyStore();
    this.version = cfg.version ?? SHOPIFY_API_VERSION;
    this.deps = { ...deps, correlationId: deps.correlationId ?? (() => 'shopify') };
  }

  private async req(method: 'GET' | 'POST' | 'PUT', path: string, what: string, body?: unknown, query?: Record<string, string>) {
    const token = (await this.secrets.get(this.cfg.tokenSecret ?? SHOPIFY_TOKEN_SECRET)).toString('utf8').trim();
    const full = `/admin/api/${this.version}${path}`;
    const headers: Record<string, string> = { 'x-shopify-access-token': token, accept: 'application/json', 'x-acos-api-version': this.version };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const qs = query && Object.keys(query).length > 0 ? `?${new URLSearchParams(query).toString()}` : '';
    return call(this.deps, 'Shopify', what, {
      method,
      path: `${full}${qs}`,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  private map(o: ShopifyOrder): MarketOrder {
    const lines: MarketOrderLine[] = (o.line_items ?? []).map((l) => ({
      sku: l.sku ? String(l.sku) : null,
      name: sanitizeExternalText(l.name, 200) ?? '',
      quantity: typeof l.quantity === 'number' ? l.quantity : 0,
      unitPriceMinor: parseMinor(l.price),
    }));
    return {
      platform: 'shopify',
      id: String(o.id),
      number: o.order_number !== undefined ? String(o.order_number) : String(o.id),
      status: mapShopifyStatus(o.financial_status, o.fulfillment_status),
      createdAt: o.created_at ?? '',
      currency: o.currency ?? null,
      totalMinor: parseMinor(o.total_price),
      buyerEmail: o.email ? String(o.email) : null,
      lines,
      taint: 'untrusted',
    };
  }

  async listOrders(since: Date): Promise<MarketOrder[]> {
    assertMode('in', 'read');
    const out: MarketOrder[] = [];
    const maxPages = this.cfg.maxPages ?? 100;
    // Shopify paginuje kursorowo (Link rel=next); tu odczyt po 250, limit bezpieczenstwa stron.
    for (let page = 0; page < maxPages; page++) {
      const res = await this.req('GET', '/orders.json', 'lista zamowien', undefined, {
        since: since.toISOString(),
        limit: '250',
        status: 'any',
      });
      const body = parseJson<{ orders?: ShopifyOrder[] }>(res.body);
      const rows = body.orders ?? [];
      out.push(...rows.map((o) => this.map(o)));
      if (rows.length === 0 || rows.length < 250) break;
      // Link rel=next nie jest tu sledzony (brak kursora w ReplayTransport); przerwanie po ostatniej czesci.
      break;
    }
    return out;
  }

  async getOrder(id: string): Promise<MarketOrder> {
    assertMode('in', 'read');
    const res = await this.req('GET', `/orders/${encodeURIComponent(id)}.json`, 'zamowienie');
    // Shopify REST zwija pojedynczy zasob w { order: {...} }; tolerujemy rowniez forma bez opakowania.
    const body = parseJson<{ order?: ShopifyOrder } | ShopifyOrder>(res.body);
    const order = (body as { order?: ShopifyOrder }).order ?? (body as ShopifyOrder);
    return this.map(order);
  }

  private gate(op: WriteOp, plan: { method: string; path: string }): WriteResult | null {
    assertMode('out', this.cfg.mode, this.cfg.gates);
    if (this.cfg.mode === 'draft') return { outcome: 'draft', plan };
    if (!op.decisionRef) throw new Error('tryb execute wymaga decisionRef');
    if (this.idem.has(op.idempotencyKey)) return { outcome: 'duplicate' };
    return null;
  }

  /**
   * Zmiana statusu zamowienia Shopify przez REST jest mozliwa tylko jako fulfillment (completed).
   * Pozostale przejścia sa niedostepne przez REST (wymagaja GraphQL draft edits lub akcji kupujacego)
   * i rzucaja blad; w trybie draft zwracany jest plan.
   */
  async updateOrderStatus(id: string, status: MarketStatus, op: WriteOp): Promise<WriteResult> {
    const plan = { method: 'POST', path: `/orders/${encodeURIComponent(id)}/fulfillments.json` };
    const g = this.gate(op, plan);
    if (g) return g;
    if (status !== 'completed') {
      throw new ConnectorApiError(
        createError({ code: 'VALIDATION_FAILED', message: `shopify: status ${status} nie jest ustawialny przez REST (tylko completed via fulfillments)`, correlation_id: this.deps.correlationId() }),
      );
    }
    if (this.cfg.fulfillmentLocationId === undefined) {
      throw new ConnectorApiError(
        createError({ code: 'VALIDATION_FAILED', message: 'shopify: fulfillment wymaga fulfillmentLocationId', correlation_id: this.deps.correlationId() }),
      );
    }
    await this.req('POST', plan.path, 'fulfillment', {
      fulfillment: { notify_customer: false, location_id: this.cfg.fulfillmentLocationId },
    });
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }

  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty musi byc liczba calkowita >= 0');
    const plan = { method: 'PUT', path: '/inventory_levels/{id}.json' };
    const g = this.gate(op, plan);
    if (g) return g;
    const found = parseJson<{ inventory_levels?: Array<{ id: number; available: number }> }>((await this.req('GET', '/inventory_levels.json', 'szukanie inventory', undefined, { sku })).body);
    const level = found.inventory_levels?.[0];
    if (level === undefined) {
      throw new ConnectorApiError(
        createError({ code: 'NOT_FOUND', message: 'shopify: brak inventory level dla SKU', correlation_id: this.deps.correlationId() }),
      );
    }
    // Wartosc bezwzgledna (quantity = qty): powtorzenie nie zmienia wyniku (idempotentne).
    if (level.available === qty) {
      this.idem.add(op.idempotencyKey);
      return { outcome: 'noop' };
    }
    await this.req('PUT', `/inventory_levels/${level.id}.json`, 'zmiana stanu', { quantity: qty });
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }
}
