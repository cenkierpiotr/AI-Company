import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { FakeErpAdapter, assertReadOnlyAdapter, type ErpAdapter, type Recording } from '../src/index.js';

const recording = JSON.parse(
  readFileSync(new URL('../fixtures/fake-erp.recording.json', import.meta.url), 'utf8'),
) as Recording;

describe('ErpAdapter: interfejs tylko do odczytu (test typu)', () => {
  it('klucze interfejsu to dokladnie name, listPurchaseOrders, listGoodsReceipts, drainSkipped', () => {
    expectTypeOf<keyof ErpAdapter>().toEqualTypeOf<'name' | 'listPurchaseOrders' | 'listGoodsReceipts' | 'drainSkipped'>();
  });

  it('brak metod zapisu w typie: dostep do create/update/delete nie kompiluje sie', () => {
    const a = new FakeErpAdapter(recording) as ErpAdapter;
    // @ts-expect-error metody zapisu nie istnieja w interfejsie
    expect(a.createPurchaseOrder).toBeUndefined();
    // @ts-expect-error metody zapisu nie istnieja w interfejsie
    expect(a.updateGoodsReceipt).toBeUndefined();
    // @ts-expect-error metody zapisu nie istnieja w interfejsie
    expect(a.deletePurchaseOrder).toBeUndefined();
  });

  it('assertReadOnlyAdapter akceptuje adapter odczytu', () => {
    expect(() => assertReadOnlyAdapter(new FakeErpAdapter(recording))).not.toThrow();
  });

  it('assertReadOnlyAdapter odrzuca adapter z metoda zapisu (takze w prototypie)', () => {
    class Bad extends FakeErpAdapter {
      createPurchaseOrder(): void {}
    }
    expect(() => assertReadOnlyAdapter(new Bad(recording))).toThrow(/createPurchaseOrder/);
    const obj = { name: 'x', listPurchaseOrders: () => [], listGoodsReceipts: () => [], pushInvoice: () => 1 };
    expect(() => assertReadOnlyAdapter(obj)).toThrow(/spoza kontraktu/);
    expect(() => assertReadOnlyAdapter({ name: 'x', listPurchaseOrders: () => [] })).toThrow(/listGoodsReceipts/);
  });
});

describe('ErpAdapter: kontrakt na nagraniu (bez sieci)', () => {
  const adapter: ErpAdapter = new FakeErpAdapter(recording);

  it('listPurchaseOrders(since) filtruje po changedAt', async () => {
    expect((await adapter.listPurchaseOrders('2026-01-01T00:00:00Z')).map((p) => p.poNumber)).toEqual([
      'PO-2026-0001',
      'PO-2026-0002',
    ]);
    expect((await adapter.listPurchaseOrders('2026-11-10T00:00:00Z')).map((p) => p.poNumber)).toEqual(['PO-2026-0002']);
  });

  it('listGoodsReceipts zwraca PZ z numerem PO', async () => {
    const gr = await adapter.listGoodsReceipts('2026-01-01T00:00:00Z');
    expect(gr).toHaveLength(1);
    expect(gr[0]?.erpDocType).toBe('PZ');
    expect(gr[0]?.poNumber).toBe('PO-2026-0001');
  });

  it('kwoty w groszach (calkowite), waluta PLN', async () => {
    for (const po of await adapter.listPurchaseOrders('2026-01-01T00:00:00Z')) {
      expect(po.currency).toBe('PLN');
      for (const l of po.lines) expect(Number.isInteger(l.unitPriceMinor)).toBe(true);
    }
  });

  it('nagranie niezgodne ze schematem jest odrzucone', () => {
    const bad = structuredClone(recording);
    (bad.purchaseOrders[0]!.record as { currency: string }).currency = 'EUR';
    expect(() => new FakeErpAdapter(bad)).toThrow();
  });

  it('nazwa adaptera wskazuje, ze to fake (nie realny ERP)', () => {
    expect(adapter.name).toMatch(/^fake:/);
  });
});
