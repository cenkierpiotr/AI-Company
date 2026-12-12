import type { GoodsReceipt, PurchaseOrder } from '@acos/erp-adapter';
import type postgres from 'postgres';
import type { ImportReport } from './import.js';

export interface BatchMeta {
  kind: 'purchase_orders' | 'goods_receipts';
  source: 'file' | 'erp';
  mappingName: string;
  mappingVersion: number;
  sourceSha256: string;
  rowsTotal: number;
  rowsFailed: number;
  errors: unknown[];
}

export interface StoreResult {
  batchId: string;
  /** rekordy faktycznie zapisane (nowe numery dokumentow) */
  inserted: number;
  /** rekordy pominiete, bo numer dokumentu juz istnieje (idempotencja) */
  duplicates: number;
  /** wiersze (pozycje) nowych dokumentow */
  rowsImported: number;
  /** wiersze (pozycje) dokumentow pominietych jako duplikaty */
  rowsDuplicate: number;
}

/** Port zapisu importu: dokumenty sa niezmienne, ponowny import po numerze nie nadpisuje. */
export interface ImportStore {
  savePurchaseOrders(meta: BatchMeta, records: PurchaseOrder[]): Promise<StoreResult>;
  saveGoodsReceipts(meta: BatchMeta, records: GoodsReceipt[]): Promise<StoreResult>;
}

export interface StoredPo extends PurchaseOrder {
  mappingVersion: number;
  sourceImportId: string;
}
export interface StoredGr extends GoodsReceipt {
  mappingVersion: number;
  sourceImportId: string;
}

export class MemoryImportStore implements ImportStore {
  readonly batches: (BatchMeta & { id: string; rowsImported: number; rowsDuplicate: number })[] = [];
  readonly purchaseOrders = new Map<string, StoredPo>();
  readonly goodsReceipts = new Map<string, StoredGr>();

  private batch(meta: BatchMeta, inserted: number, duplicates: number): string {
    const id = `batch-${this.batches.length + 1}`;
    this.batches.push({ ...meta, id, rowsImported: inserted, rowsDuplicate: duplicates });
    return id;
  }

  async savePurchaseOrders(meta: BatchMeta, records: PurchaseOrder[]): Promise<StoreResult> {
    const fresh = records.filter((r) => !this.purchaseOrders.has(r.poNumber));
    const rowsImported = fresh.reduce((n, r) => n + r.lines.length, 0);
    const rowsDuplicate = records.reduce((n, r) => n + r.lines.length, 0) - rowsImported;
    const batchId = this.batch(meta, rowsImported, rowsDuplicate);
    for (const r of fresh) this.purchaseOrders.set(r.poNumber, { ...r, mappingVersion: meta.mappingVersion, sourceImportId: batchId });
    return { batchId, inserted: fresh.length, duplicates: records.length - fresh.length, rowsImported, rowsDuplicate };
  }

  async saveGoodsReceipts(meta: BatchMeta, records: GoodsReceipt[]): Promise<StoreResult> {
    const fresh = records.filter((r) => !this.goodsReceipts.has(r.grNumber));
    const rowsImported = fresh.reduce((n, r) => n + r.lines.length, 0);
    const rowsDuplicate = records.reduce((n, r) => n + r.lines.length, 0) - rowsImported;
    const batchId = this.batch(meta, rowsImported, rowsDuplicate);
    for (const r of fresh) this.goodsReceipts.set(r.grNumber, { ...r, mappingVersion: meta.mappingVersion, sourceImportId: batchId });
    return { batchId, inserted: fresh.length, duplicates: records.length - fresh.length, rowsImported, rowsDuplicate };
  }
}

export class PgImportStore implements ImportStore {
  constructor(private readonly sql: postgres.Sql) {}

  private async insertBatch(tx: postgres.TransactionSql, meta: BatchMeta): Promise<string> {
    const rows = await tx<{ id: string }[]>`
      INSERT INTO import_batches (kind, source, mapping_name, mapping_version, source_sha256, rows_total, rows_imported, rows_failed, rows_duplicate, report)
      VALUES (${meta.kind}, ${meta.source}, ${meta.mappingName}, ${meta.mappingVersion}, ${meta.sourceSha256}, ${meta.rowsTotal}, 0, ${meta.rowsFailed}, 0, ${tx.json(meta.errors as never)})
      RETURNING id`;
    return (rows[0] as { id: string }).id;
  }

  async savePurchaseOrders(meta: BatchMeta, records: PurchaseOrder[]): Promise<StoreResult> {
    return this.sql.begin(async (tx) => {
      const batchId = await this.insertBatch(tx, meta);
      let inserted = 0;
      let insertedRows = 0;
      for (const r of records) {
        const got = await tx<{ id: string }[]>`
          INSERT INTO purchase_orders (po_number, supplier_nip_hash, order_date, currency, mapping_version, source_import_id)
          VALUES (${r.poNumber}, ${r.supplierNipHash}, ${r.orderDate}, 'PLN', ${meta.mappingVersion}, ${batchId})
          ON CONFLICT (po_number) DO NOTHING RETURNING id`;
        const id = got[0]?.id;
        if (!id) continue;
        inserted++;
        insertedRows += r.lines.length;
        for (const l of r.lines) {
          await tx`INSERT INTO po_lines (purchase_order_id, line_no, sku, qty, unit, unit_price_minor)
            VALUES (${id}, ${l.lineNo}, ${l.sku}, ${l.qty}, ${l.unit}, ${l.unitPriceMinor})`;
        }
      }
      const rowsDuplicate = records.reduce((n, r) => n + r.lines.length, 0) - insertedRows;
      await tx`UPDATE import_batches SET rows_imported = ${insertedRows}, rows_duplicate = ${rowsDuplicate} WHERE id = ${batchId}`;
      return { batchId, inserted, duplicates: records.length - inserted, rowsImported: insertedRows, rowsDuplicate };
    });
  }

  async saveGoodsReceipts(meta: BatchMeta, records: GoodsReceipt[]): Promise<StoreResult> {
    return this.sql.begin(async (tx) => {
      const batchId = await this.insertBatch(tx, meta);
      let inserted = 0;
      let insertedRows = 0;
      for (const r of records) {
        const got = await tx<{ id: string }[]>`
          INSERT INTO goods_receipts (gr_number, po_number, receipt_date, erp_doc_type, mapping_version, source_import_id)
          VALUES (${r.grNumber}, ${r.poNumber}, ${r.receiptDate}, 'PZ', ${meta.mappingVersion}, ${batchId})
          ON CONFLICT (gr_number) DO NOTHING RETURNING id`;
        const id = got[0]?.id;
        if (!id) continue;
        inserted++;
        insertedRows += r.lines.length;
        for (const l of r.lines) {
          await tx`INSERT INTO gr_lines (goods_receipt_id, line_no, sku, qty, unit)
            VALUES (${id}, ${l.lineNo}, ${l.sku}, ${l.qty}, ${l.unit})`;
        }
      }
      const rowsDuplicate = records.reduce((n, r) => n + r.lines.length, 0) - insertedRows;
      await tx`UPDATE import_batches SET rows_imported = ${insertedRows}, rows_duplicate = ${rowsDuplicate} WHERE id = ${batchId}`;
      return { batchId, inserted, duplicates: records.length - inserted, rowsImported: insertedRows, rowsDuplicate };
    });
  }
}

export const metaFromReport = (r: ImportReport, source: 'file' | 'erp'): BatchMeta => ({
  kind: r.kind,
  source,
  mappingName: r.mappingName,
  mappingVersion: r.mappingVersion,
  sourceSha256: r.sourceSha256,
  rowsTotal: r.rowsTotal,
  rowsFailed: r.rowsFailed,
  errors: r.errors,
});
