import { z } from 'zod';
import type { ErpAdapter } from './adapter.js';
import { GoodsReceiptSchema, PurchaseOrderSchema, type GoodsReceipt, type PurchaseOrder } from './types.js';

// Nagranie odpowiedzi ERP (fixtures/*.json). Rekordy maja `changedAt` (ISO), po ktorym dziala filtr `since`.
export const RecordingSchema = z.object({
  system: z.string().min(1),
  purchaseOrders: z.array(z.object({ changedAt: z.string(), record: PurchaseOrderSchema })),
  goodsReceipts: z.array(z.object({ changedAt: z.string(), record: GoodsReceiptSchema })),
});
export type Recording = z.infer<typeof RecordingSchema>;

/** Adapter testowy: odtwarza nagranie. NIE jest adapterem zadnego realnego ERP (ADR-0012 w stanie proposed, G5). */
export class FakeErpAdapter implements ErpAdapter {
  readonly name: string;
  private readonly rec: Recording;
  constructor(recording: unknown) {
    this.rec = RecordingSchema.parse(recording);
    this.name = `fake:${this.rec.system}`;
  }
  listPurchaseOrders(since: string): Promise<PurchaseOrder[]> {
    return Promise.resolve(this.rec.purchaseOrders.filter((r) => r.changedAt >= since).map((r) => r.record));
  }
  listGoodsReceipts(since: string): Promise<GoodsReceipt[]> {
    return Promise.resolve(this.rec.goodsReceipts.filter((r) => r.changedAt >= since).map((r) => r.record));
  }
}
