import { EVT_ORDER_RECEIVED } from '@acos/contracts';
import type { ConnectorMode } from '@acos/connector-sdk';

export type ShopStatus = 'pending' | 'processing' | 'on_hold' | 'completed' | 'cancelled' | 'refunded' | 'failed' | 'unknown';

export interface ShopOrderLine {
  sku: string | null;
  name: string;
  quantity: number;
  /** Cena jednostkowa brutto w groszach (zakladamy 2 miejsca po przecinku). */
  unitPriceMinor: number;
}

export interface ShopOrder {
  platform: 'woocommerce' | 'prestashop';
  id: string;
  number: string;
  status: ShopStatus;
  createdAt: string;
  currency: string | null;
  totalMinor: number;
  buyerEmail: string | null;
  lines: ShopOrderLine[];
  /** Tresc z zewnatrz: do dalszej obrobki tylko przez guardrails. */
  taint: 'untrusted';
}

/** Port sklepu: IN (listOrders, getOrder) i OUT (updateOrderStatus, updateStock). */
export interface ShopPort {
  listOrders(since: Date): Promise<ShopOrder[]>;
  getOrder(id: string): Promise<ShopOrder>;
  updateOrderStatus(id: string, status: ShopStatus, op: WriteOp): Promise<WriteResult>;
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

export interface OrderReceivedEvent {
  type: typeof EVT_ORDER_RECEIVED;
  eventId: string;
  taint: 'untrusted';
  order: ShopOrder;
}

/** Zdarzenie IN; eventId stabilny, wiec ponowna publikacja jest deduplikowana. */
export function orderReceivedEvent(shopId: string, order: ShopOrder): OrderReceivedEvent {
  return { type: EVT_ORDER_RECEIVED, eventId: `order:${order.platform}:${shopId}:${order.id}`, taint: 'untrusted', order };
}

export type { ConnectorMode };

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
