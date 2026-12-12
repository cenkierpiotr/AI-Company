import { z } from 'zod';

// Kanoniczne rekordy zamowien zakupu (PO) i dokumentow przyjecia (goods_receipt; w ERP: PZ).
// Kwoty w groszach (liczby calkowite), waluta wylacznie PLN, ilosc jako ciag dziesietny (bez float).
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'oczekiwano daty YYYY-MM-DD');
const qty = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'oczekiwano nieujemnej liczby dziesietnej (kropka)');
const poNumber = z.string().min(1).max(64).regex(/^[^\s@]+$/, 'numer bez spacji i znaku @');
const hex64 = z.string().regex(/^[0-9a-f]{64}$/);

export const PoLineSchema = z.object({
  lineNo: z.number().int().positive(),
  sku: z.string().min(1).max(64),
  qty,
  unit: z.string().min(1).max(16),
  unitPriceMinor: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
export type PoLine = z.infer<typeof PoLineSchema>;

export const PurchaseOrderSchema = z.object({
  poNumber,
  // SHA-256 hex NIP-u dostawcy (NIP jednoosobowej dzialalnosci to PII); powiazanie z counterparties robi M3-T02.
  supplierNipHash: hex64.nullable(),
  orderDate: isoDate,
  currency: z.literal('PLN'),
  lines: z.array(PoLineSchema).min(1),
});
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;

export const GrLineSchema = z.object({
  lineNo: z.number().int().positive(),
  sku: z.string().min(1).max(64),
  qty,
  unit: z.string().min(1).max(16),
});
export type GrLine = z.infer<typeof GrLineSchema>;

export const GoodsReceiptSchema = z.object({
  grNumber: poNumber,
  poNumber,
  receiptDate: isoDate,
  // W ERP dokument przyjecia zewnetrznego PZ (WZ to wydanie); model nazywa go goods_receipt.
  erpDocType: z.literal('PZ'),
  lines: z.array(GrLineSchema).min(1),
});
export type GoodsReceipt = z.infer<typeof GoodsReceiptSchema>;
