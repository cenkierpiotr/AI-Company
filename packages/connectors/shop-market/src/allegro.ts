import { createHash } from 'node:crypto';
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

/** Wersja API Allegro REST (naglowek Accept/Content-Type). Docs: ALLEGRO_DOCS_URL. */
export const ALLEGRO_API_VERSION = 'application/vnd.allegro.public.v1+json';
export const ALLEGRO_BASE_URL = 'https://api.allegro.pl';
export const ALLEGRO_DOCS_URL = 'https://developer.allegro.pl/tutorials/jak-obslugiwac-zamowienia-GRaj0qyvwtR';
export const ALLEGRO_TOKEN_SECRET = 'allegro:api:access_token';
const PAGE_LIMIT = 100;
const MAX_OFFSET = 10_000;

export interface AllegroConfig {
  mode: ConnectorMode;
  gates?: ModeGates;
  /** Nazwa sekretu z tokenem Bearer (OAuth2 access_token z flow kodu lub urzadzeniowego). */
  tokenSecret?: string;
  /** Rozwiazanie SKU (offer.external.id) na id oferty Allegro (potrzebne do zmiany stanu). */
  resolveOfferId?: (sku: string) => Promise<string | undefined>;
  idempotency?: IdempotencyStore;
  /** Domyslny limit stron (zabezpieczenie). */
  maxPages?: number;
}

interface AllegroLine {
  offer?: { id?: string; name?: string; external?: { id?: string } };
  quantity?: number;
  price?: { amount?: string; currency?: string };
}
interface AllegroCheckoutForm {
  id: string;
  status?: string;
  fulfillment?: { status?: string };
  buyer?: { email?: string };
  lineItems?: AllegroLine[];
  summary?: { totalToPay?: { amount?: string; currency?: string } };
  boughtAt?: string;
  updatedAt?: string;
  revision?: string;
}

const ORDER_MAP: Record<string, MarketStatus> = {
  BOUGHT: 'processing',
  FILLED_IN: 'processing',
  READY_FOR_PROCESSING: 'processing',
  CANCELLED: 'cancelled',
};
const FULFILLMENT_MAP: Record<string, MarketStatus> = {
  NEW: 'pending',
  PROCESSING: 'processing',
  READY_FOR_SHIPMENT: 'processing',
  SENT: 'completed',
  PICKED_UP: 'completed',
  RETURNED: 'refunded',
};

/** Mapuje status zamowienia Allegro (status + fulfillment.status) na MarketStatus. */
export function mapAllegroStatus(status: string | undefined, fulfillment: string | undefined): MarketStatus {
  if (status !== undefined && ORDER_MAP[status] !== undefined) return ORDER_MAP[status]!;
  if (fulfillment !== undefined && FULFILLMENT_MAP[fulfillment] !== undefined) return FULFILLMENT_MAP[fulfillment]!;
  return 'unknown';
}

/** Mapuje MarketStatus na status fulfillment Allegro (OUT). Wartosci nieobslugiwane rzucaja blad. */
export function allegroFulfillmentOut(s: MarketStatus): string {
  switch (s) {
    case 'pending':
      return 'NEW';
    case 'processing':
      return 'PROCESSING';
    case 'completed':
      return 'SENT';
    default:
      throw new Error(`status ${s} nie jest obslugiwany przez fulfillment Allegro`);
  }
}

/** Konektor marketplace Allegro: IN (checkout-forms) i OUT (fulfillment, stan oferty). Domyslnie draft. */
export class AllegroConnector implements MarketPort {
  readonly name = 'shop-market';
  private readonly idem: IdempotencyStore;
  private readonly deps: HttpDeps;

  constructor(deps: HttpDeps, private readonly secrets: SecretStore, private readonly cfg: AllegroConfig) {
    this.idem = cfg.idempotency ?? new InMemoryIdempotencyStore();
    this.deps = { ...deps, correlationId: deps.correlationId ?? (() => 'allegro') };
  }

  private async req(method: 'GET' | 'PUT' | 'POST', path: string, what: string, body?: unknown) {
    const token = (await this.secrets.get(this.cfg.tokenSecret ?? ALLEGRO_TOKEN_SECRET)).toString('utf8').trim();
    const headers: Record<string, string> = { accept: ALLEGRO_API_VERSION, authorization: `Bearer ${token}` };
    if (body !== undefined) {
      headers['content-type'] = ALLEGRO_API_VERSION;
    }
    return call(this.deps, 'Allegro', what, {
      method,
      path,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  private map(o: AllegroCheckoutForm): MarketOrder {
    const lines: MarketOrderLine[] = (o.lineItems ?? []).map((l) => ({
      sku: l.offer?.external?.id ? l.offer.external.id : null,
      name: sanitizeExternalText(l.offer?.name, 200) ?? '',
      quantity: typeof l.quantity === 'number' ? l.quantity : 0,
      unitPriceMinor: parseMinor(l.price?.amount),
    }));
    const total = o.summary?.totalToPay;
    return {
      platform: 'allegro',
      id: o.id,
      number: o.id,
      status: mapAllegroStatus(o.status, o.fulfillment?.status),
      createdAt: o.boughtAt ?? o.updatedAt ?? '',
      currency: total?.currency ?? null,
      totalMinor: parseMinor(total?.amount),
      buyerEmail: o.buyer?.email ? String(o.buyer.email) : null,
      lines,
      taint: 'untrusted',
    };
  }

  async listOrders(since: Date): Promise<MarketOrder[]> {
    assertMode('in', 'read');
    const out: MarketOrder[] = [];
    const maxPages = this.cfg.maxPages ?? 100;
    const sinceIso = since.toISOString();
    for (let page = 0; page < maxPages; page++) {
      const offset = page * PAGE_LIMIT;
      if (offset + PAGE_LIMIT > MAX_OFFSET) break;
      const q = new URLSearchParams({ limit: String(PAGE_LIMIT), offset: String(offset), 'lineItems.boughtAt.gte': sinceIso });
      const res = await this.req('GET', `/order/checkout-forms?${q.toString()}`, 'lista zamowien');
      const body = parseJson<{ checkoutForms?: AllegroCheckoutForm[]; count?: number }>(res.body);
      const rows = body.checkoutForms ?? [];
      out.push(...rows.map((o) => this.map(o)));
      if (rows.length === 0 || rows.length < PAGE_LIMIT) break;
    }
    return out;
  }

  async getOrder(id: string): Promise<MarketOrder> {
    assertMode('in', 'read');
    const res = await this.req('GET', `/order/checkout-forms/${encodeURIComponent(id)}`, 'zamowienie');
    return this.map(parseJson<AllegroCheckoutForm>(res.body));
  }

  private gate(op: WriteOp, plan: { method: string; path: string }): WriteResult | null {
    assertMode('out', this.cfg.mode, this.cfg.gates);
    if (this.cfg.mode === 'draft') return { outcome: 'draft', plan };
    if (!op.decisionRef) throw new Error('tryb execute wymaga decisionRef');
    if (this.idem.has(op.idempotencyKey)) return { outcome: 'duplicate' };
    return null;
  }

  async updateOrderStatus(id: string, status: MarketStatus, op: WriteOp): Promise<WriteResult> {
    const plan = { method: 'PUT', path: `/order/checkout-forms/${encodeURIComponent(id)}/fulfillment` };
    const g = this.gate(op, plan);
    if (g) return g;
    const target = allegroFulfillmentOut(status);
    // Odczyt biezacego stanu i revision (PUT bez zgodnej revision konczy sie 409).
    const cur = parseJson<AllegroCheckoutForm>((await this.req('GET', `/order/checkout-forms/${encodeURIComponent(id)}`, 'odczyt przed zmiana')).body);
    if (cur.fulfillment?.status === target) {
      this.idem.add(op.idempotencyKey);
      return { outcome: 'noop' };
    }
    const revision = cur.revision !== undefined ? `?checkoutForm.revision=${encodeURIComponent(cur.revision)}` : '';
    await this.req('PUT', `${plan.path}${revision}`, 'zmiana statusu', { status: target });
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }

  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    if (!Number.isInteger(qty) || qty < 0) throw new Error('qty musi byc liczba calkowita >= 0');
    const plan = { method: 'PUT', path: '/sale/offer-quantity-change-commands/{commandId}' };
    const g = this.gate(op, plan);
    if (g) return g;
    const offerId = this.cfg.resolveOfferId ? await this.cfg.resolveOfferId(sku) : undefined;
    if (offerId === undefined) {
      throw new ConnectorApiError(
        createError({ code: 'NOT_FOUND', message: 'allegro: nie znaleziono oferty dla SKU', correlation_id: this.deps.correlationId() }),
      );
    }
    // PUT na jednorazowym commandId (UUID, hedera idempotencji) z wartoscia bezwzgledna FIXED:
    // powtorzenie tego samego zadania nie zmienia wyniku i nie tworzy kolejnego POST-efektu.
    const commandId = commandIdFromKey(op.idempotencyKey);
    await this.req(
      'PUT',
      `/sale/offer-quantity-change-commands/${commandId}`,
      'zmiana stanu oferty',
      {
        modification: { changeType: 'FIXED', value: qty },
        offerCriteria: [{ type: 'CONTAINS_OFFERS', offers: [{ id: offerId }] }],
      },
    );
    this.idem.add(op.idempotencyKey);
    return { outcome: 'applied' };
  }
}

/** Stabilny UUID v4-ksztaltu z klucza idempotencji (commandId musi byc generowane przez klienta). */
export function commandIdFromKey(key: string): string {
  const h = createHash('sha256').update(`allegro:${key}`).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}
