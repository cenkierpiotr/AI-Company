import { assertReadOnlyAdapter, type ErpAdapter } from '@acos/erp-adapter';
import { parseGoodsReceipts, parsePurchaseOrders, type ImportReport } from './import.js';
import { loadMapping } from './mapping.js';
import { sha256Hex } from './normalize.js';
import { metaFromReport, type ImportStore, type StoreResult } from './store.js';

export interface ImportOutcome extends StoreResult {
  report: ImportReport;
}

interface FileOpts {
  mapping: string;
  version?: number;
  filename?: string;
}

export async function importPurchaseOrdersFile(store: ImportStore, buf: Uint8Array, opts: FileOpts): Promise<ImportOutcome> {
  const parsed = parsePurchaseOrders(buf, loadMapping(opts.mapping, opts.version), opts.filename);
  const res = await store.savePurchaseOrders(metaFromReport(parsed.report, 'file'), parsed.records);
  return { ...res, report: parsed.report };
}

export async function importGoodsReceiptsFile(store: ImportStore, buf: Uint8Array, opts: FileOpts): Promise<ImportOutcome> {
  const parsed = parseGoodsReceipts(buf, loadMapping(opts.mapping, opts.version), opts.filename);
  const res = await store.saveGoodsReceipts(metaFromReport(parsed.report, 'file'), parsed.records);
  return { ...res, report: parsed.report };
}

/** Synchronizacja z ERP (tylko odczyt). Rekordy z adaptera sa juz kanoniczne; mapping_name = `erp:<nazwa>`, wersja 1. */
export async function syncFromErp(adapter: ErpAdapter, store: ImportStore, since: string): Promise<{ purchaseOrders: StoreResult; goodsReceipts: StoreResult }> {
  assertReadOnlyAdapter(adapter);
  const pos = await adapter.listPurchaseOrders(since);
  const grs = await adapter.listGoodsReceipts(since);
  const base = (kind: 'purchase_orders' | 'goods_receipts', data: unknown[], rows: number) => ({
    kind,
    source: 'erp' as const,
    mappingName: `erp:${adapter.name.toLowerCase().replace(/[^a-z0-9.-]/g, '-').slice(0, 56)}`,
    mappingVersion: 1,
    sourceSha256: sha256Hex(JSON.stringify(data)),
    rowsTotal: rows,
    rowsFailed: 0,
    errors: [],
  });
  const poRows = pos.reduce((n, r) => n + r.lines.length, 0);
  const grRows = grs.reduce((n, r) => n + r.lines.length, 0);
  return {
    purchaseOrders: await store.savePurchaseOrders(base('purchase_orders', pos, poRows), pos),
    goodsReceipts: await store.saveGoodsReceipts(base('goods_receipts', grs, grRows), grs),
  };
}
