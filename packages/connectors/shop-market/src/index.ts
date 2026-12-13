// Konektor marketplace (Allegro REST, Shopify Admin REST API).
// Status: zbudowany wg dokumentacji, niezweryfikowany na zywo (docs/connectors/shop-market.md).
export const API_VERSION = 'allegro application/vnd.allegro.public.v1+json; shopify admin-rest 2026-01 (kwartalne)';
export const DOCS_URL = 'https://developer.allegro.pl/tutorials/jak-obslugiwac-zamowienia-GRaj0qyvwtR';

export * from './types.js';
export * from './http.js';
export * from './allegro.js';
export * from './shopify.js';

import type { MarketOrder, MarketPort, MarketStatus, WriteOp, WriteResult } from './types.js';

/** Atrapa do testow i trybu draft: nic nie wysyla. */
export class FakeShopMarketConnector implements MarketPort {
  readonly name = 'shop-market';
  readonly orders: MarketOrder[] = [];
  readonly writes: string[] = [];
  async listOrders(): Promise<MarketOrder[]> { return this.orders; }
  async getOrder(id: string): Promise<MarketOrder> {
    const o = this.orders.find((x) => x.id === id);
    if (!o) throw new Error('brak zamowienia');
    return o;
  }
  async updateOrderStatus(id: string, status: MarketStatus, op: WriteOp): Promise<WriteResult> {
    this.writes.push(`status:${id}:${status}:${op.idempotencyKey}`);
    return { outcome: 'draft' };
  }
  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    this.writes.push(`stock:${sku}:${qty}:${op.idempotencyKey}`);
    return { outcome: 'draft' };
  }
}

export { connectorManifest } from './manifest.js';
