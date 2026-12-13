// Konektor sklepow open source (WooCommerce REST v3, PrestaShop webservice).
// Status: zbudowany wg dokumentacji, niezweryfikowany na zywo (docs/connectors/shop-oss.md).
export const API_VERSION = 'woocommerce wc/v3; prestashop webservice 1.7-9.x';
export const DOCS_URL = 'https://woocommerce.github.io/woocommerce-rest-api-docs/';

export * from './types.js';
export * from './http.js';
export * from './oauth1.js';
export * from './woocommerce.js';
export * from './prestashop.js';
import type { ShopOrder, ShopPort, ShopStatus, WriteOp, WriteResult } from './types.js';

/** Atrapa do testow i trybu draft: nic nie wysyla. */
export class FakeShopOssConnector implements ShopPort {
  readonly name = 'shop-oss';
  readonly orders: ShopOrder[] = [];
  readonly writes: string[] = [];
  async listOrders(): Promise<ShopOrder[]> { return this.orders; }
  async getOrder(id: string): Promise<ShopOrder> {
    const o = this.orders.find((x) => x.id === id);
    if (!o) throw new Error('brak zamowienia');
    return o;
  }
  async updateOrderStatus(id: string, status: ShopStatus, op: WriteOp): Promise<WriteResult> {
    this.writes.push(`status:${id}:${status}:${op.idempotencyKey}`);
    return { outcome: 'draft' };
  }
  async updateStock(sku: string, qty: number, op: WriteOp): Promise<WriteResult> {
    this.writes.push(`stock:${sku}:${qty}:${op.idempotencyKey}`);
    return { outcome: 'draft' };
  }
}

export { connectorManifest } from './manifest.js';
