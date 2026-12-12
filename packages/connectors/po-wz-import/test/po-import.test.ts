import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MemoryImportStore,
  importGoodsReceiptsFile,
  importPurchaseOrdersFile,
  syncFromErp,
} from '../src/index.js';
import { FakeErpAdapter } from '@acos/erp-adapter';

const fx = (n: string): Buffer => readFileSync(new URL(`../fixtures/${n}`, import.meta.url));

describe('import PO z pliku', () => {
  it('500 wierszy z 30 bledami: 470 zaimportowanych, bledy z numerem wiersza i przyczyna, bez wartosci komorek', async () => {
    const store = new MemoryImportStore();
    const out = await importPurchaseOrdersFile(store, fx('po-500-with-30-errors.csv'), { mapping: 'po-default', version: 1 });
    expect(out.report.rowsTotal).toBe(500);
    expect(out.report.rowsFailed).toBe(30);
    expect(out.report.errors.length).toBeGreaterThanOrEqual(30);
    expect(out.rowsImported).toBe(470);
    for (const e of out.report.errors) {
      expect(e.row).toBeGreaterThanOrEqual(2);
      expect(e.code).toMatch(/^[a-z_]+$/);
      expect(Object.keys(e).sort()).toEqual(['code', 'field', 'row']);
    }
  });

  it('ponowny import tego samego pliku jest idempotentny po po_number', async () => {
    const store = new MemoryImportStore();
    const a = await importPurchaseOrdersFile(store, fx('po-valid.csv'), { mapping: 'po-default', version: 1 });
    const b = await importPurchaseOrdersFile(store, fx('po-valid.csv'), { mapping: 'po-default', version: 1 });
    expect(a.inserted).toBe(3);
    expect(b.inserted).toBe(0);
    expect(b.duplicates).toBe(3);
    expect(b.rowsImported).toBe(0);
    expect(b.rowsDuplicate).toBe(4);
    expect(store.purchaseOrders.size).toBe(3);
  });

  it('zmiana mapowania podbija mapping_version i nie zmienia starych rekordow', async () => {
    const store = new MemoryImportStore();
    await importPurchaseOrdersFile(store, fx('po-valid.csv'), { mapping: 'po-default', version: 1 });
    const before = JSON.stringify([...store.purchaseOrders.values()]);
    const v2 = fx('po-valid.csv').toString('utf8').replace(/^[^\n]*\n/, (h) => h.replace('po_number', 'nr_zamowienia'));
    const out = await importPurchaseOrdersFile(store, Buffer.from(v2), { mapping: 'po-default', version: 2 });
    expect(out.report.mappingVersion).toBe(2);
    expect(JSON.stringify([...store.purchaseOrders.values()])).toBe(before);
    expect(store.batches.map((b) => b.mappingVersion)).toEqual([1, 2]);
  });

  it('CP1250 ze srednikiem i przecinkiem; zla data 31.02 odrzucona', async () => {
    const store = new MemoryImportStore();
    const out = await importPurchaseOrdersFile(store, fx('po-cp1250-semicolon.csv'), { mapping: 'po-pl-cp1250' });
    expect(out.report.rowsFailed).toBe(1);
    expect(out.report.errors[0]).toMatchObject({ field: 'orderDate', code: 'invalid_date' });
  });

  it('XLSX', async () => {
    const store = new MemoryImportStore();
    const out = await importPurchaseOrdersFile(store, fx('po-valid.xlsx'), { mapping: 'po-default', version: 1, filename: 'po-valid.xlsx' });
    expect(out.report.rowsFailed).toBe(0);
    expect(store.purchaseOrders.has('PO-X-1')).toBe(true);
    expect(store.purchaseOrders.get('PO-X-1')?.orderDate).toBe('2026-11-01');
  });

  it('brak wymaganej kolumny: blad calego pliku', async () => {
    const store = new MemoryImportStore();
    await expect(importPurchaseOrdersFile(store, Buffer.from('a,b\n1,2\n'), { mapping: 'po-default', version: 1 })).rejects.toThrow(/Brak kolumn/);
  });
});

describe('import przyjec (PZ)', () => {
  it('odrzuca ilosc z 5 miejscami po przecinku', async () => {
    const store = new MemoryImportStore();
    const out = await importGoodsReceiptsFile(store, fx('gr-valid.csv'), { mapping: 'gr-default' });
    expect(out.report.rowsFailed).toBe(1);
    expect(out.report.errors[0]).toMatchObject({ field: 'qty', code: 'invalid_quantity' });
    for (const g of store.goodsReceipts.values()) expect(g.erpDocType).toBe('PZ');
  });
});

describe('synchronizacja z ERP', () => {
  it('zapisuje rekordy z adaptera tylko do odczytu jako source=erp', async () => {
    const rec = JSON.parse(readFileSync(new URL('../../erp-adapter/fixtures/fake-erp.recording.json', import.meta.url), 'utf8'));
    const adapter = new FakeErpAdapter(rec);
    const store = new MemoryImportStore();
    const r = await syncFromErp(adapter, store, '2000-01-01T00:00:00Z');
    expect(r.purchaseOrders.inserted).toBeGreaterThan(0);
    expect(store.batches.every((b) => b.source === 'erp' && b.mappingName.startsWith('erp:'))).toBe(true);
  });

  it('odrzuca adapter z metoda zapisu', async () => {
    const bad = { name: 'x', listPurchaseOrders: async () => [], listGoodsReceipts: async () => [], createOrder: async () => {} };
    await expect(syncFromErp(bad as never, new MemoryImportStore(), '2000-01-01')).rejects.toThrow(/tylko do odczytu/);
  });
});
