import { EVT_ORDER_RECEIVED } from '@acos/contracts';
import type { ConnectorMode } from '@acos/connector-sdk';

/**
 * Konektor marketplace (Allegro, Shopify). Status: zbudowany wg dokumentacji, niezweryfikowany
 * na zywo (docs/connectors/shop-market.md). Port jest zgodny z ShopPort z K18 (shop-oss);
 * wspolna unifikacja portu zostaje do Z1 (patrz docs/connectors/shop-market.md).
 */

export type MarketStatus = 'pending' | 'processing' | 'on_hold' | 'completed' | 'cancelled' | 'refunded' | 'failed' | 'unknown';

export interface MarketOrderLine {
  sku: string | null;
  name: string;
  quantity: number;
  /** Cena jednostkowa brutto w groszach (zakladamy 2 miejsca po przecinku). */
  unitPriceMinor: number;
}

export interface MarketOrder {
  platform: 'allegro' | 'shopify';
  id: string;
  number: string;
  status: MarketStatus;
  createdAt: string;
  currency: string | null;
  totalMinor: number;
  buyerEmail: string | null;
  lines: MarketOrderLine[];
  /** Tresc z zewnatrz: do dalszej obrobki tylko przez guardrails. */
  taint: 'untrusted';
}

/** Port marketplace: IN (listOrders, getOrder) i OUT (updateOrderStatus, updateStock). */
export interface MarketPort {
  listOrders(since: Date): Promise<MarketOrder[]>;
  getOrder(id: string): Promise<MarketOrder>;
  updateOrderStatus(id: string, status: MarketStatus, op: WriteOp): Promise<WriteResult>;
  updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult>;
}

export interface WriteOp {
  /** Klucz idempotencji operacji: to samo wywolanie dwa razy daje jeden skutek. */
  idempotencyKey: string;
  /** Wymagany w trybie execute. */
  decisionRef?: string;
}

export interface WriteResult {
  outcome: 'draft' | 'applied' | 'noop' | 'duplicate';
  /** W trybie draft: plan zadania bez wysylki. */
  plan?: { method: string; path: string };
}

export interface IdempotencyStore {
  has(key: string): boolean;
  add(key: string): void;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly keys = new Set<string>();
  has(key: string): boolean {
    return this.keys.has(key);
  }
  add(key: string): void {
    this.keys.add(key);
  }
}

/**
 * Zdarzenie IN (odpowiednik OrderReceivedEvent z shop-oss); eventId stabilny, wiec ponowna publikacja jest deduplikowana.
 * Temat pochodzi z jedynego zrodla prawdy: packages/contracts/src/subjects.ts (EVT_ORDER_RECEIVED).
 */
export interface OrderReceivedEvent {
  type: typeof EVT_ORDER_RECEIVED;
  eventId: string;
  taint: 'untrusted';
  order: MarketOrder;
}

export function orderReceivedEvent(shopId: string, order: MarketOrder): OrderReceivedEvent {
  return {
    type: EVT_ORDER_RECEIVED,
    eventId: `order:${order.platform}:${shopId}:${order.id}`,
    taint: 'untrusted',
    order,
  };
}

/** "29.35" -> 2935 (bez bledow zmiennoprzecinkowych). */
export function parseMinor(v: string | number | undefined | null): number {
  if (v === undefined || v === null || v === '') return 0;
  const s = String(v).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return 0;
  const frac = ((m[3] ?? '') + '00').slice(0, 2);
  const n = Number(m[2]) * 100 + Number(frac);
  return m[1] === '-' ? -n : n;
}

/** Tresc z zewnatrz jest nieufna: znaki sterujace usuniete, dlugosc ograniczona, nigdy do promptu bez guardrails. */
export function sanitizeExternalText(s: unknown, max = 200): string | undefined {
  if (typeof s !== 'string') return undefined;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, max) : undefined;
}

export type { ConnectorMode };
