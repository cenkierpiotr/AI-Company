import { describe, expect, it } from 'vitest';
import { ManualClock, MemoryKeyStore, runImport, seededRandom, type ErpAdapter, type ImportSink, type PurchaseOrder } from '../src/index.js';

const po = (n: string): PurchaseOrder => ({ poNumber: n, supplierNipHash: null, orderDate: '2026-12-02', currency: 'PLN', lines: [{ lineNo: 1, sku: 'A', qty: '1', unit: 'szt', unitPriceMinor: 100 }] });
const adapter = (pos: PurchaseOrder[]): ErpAdapter => ({ listPurchaseOrders: async () => pos, listGoodsReceipts: async () => [] }) as unknown as ErpAdapter;
const sink = (saved: string[]): ImportSink => ({ savePurchaseOrder: async (p) => void saved.push(p.poNumber), saveGoodsReceipt: async () => undefined });
const deps = (store: MemoryKeyStore, saved: string[], pos: PurchaseOrder[]) => ({ provider: 'fake' as const, adapter: adapter(pos), store, sink: sink(saved), clock: new ManualClock(0), random: seededRandom(1) });

describe('import ERP: claim i bledy magazynu kluczy', () => {
  it('claim zajety przez inna instancje to nie czysty duplikat: status partial, zeby HWM nie przesunal sie za rekord', async () => {
    const store = new MemoryKeyStore();
    await store.claim('fake:purchase_order:A');
    const saved: string[] = [];
    const r = await runImport(deps(store, saved, [po('A'), po('B')]), '2026-12-01T00:00:00Z');
    expect(saved).toEqual(['B']);
    expect(r.status).toBe('partial');
    expect(r.failures).toEqual([expect.objectContaining({ kind: 'key_store', externalId: 'A' })]);
  });

  it('wyjatek has/claim dla jednego rekordu (np. klucz odrzucony przez CHECK) nie zatrzymuje reszty importu', async () => {
    const store = new MemoryKeyStore();
    const origClaim = store.claim.bind(store);
    store.claim = (k: string) => (k.endsWith(':BAD') ? Promise.reject(new Error('check violation')) : origClaim(k));
    const saved: string[] = [];
    const r = await runImport(deps(store, saved, [po('BAD'), po('B'), po('C')]), '2026-12-01T00:00:00Z');
    expect(saved).toEqual(['B', 'C']);
    expect(r.imported.purchaseOrders).toBe(2);
    expect(r.status).toBe('partial');
  });

  it('po udanym imporcie claim jest zdjety (add), a kolejny bieg widzi klucz jako duplikat', async () => {
    const store = new MemoryKeyStore();
    const saved: string[] = [];
    await runImport(deps(store, saved, [po('A')]), '2026-12-01T00:00:00Z');
    expect(store.claims.size).toBe(0);
    const r2 = await runImport(deps(store, saved, [po('A')]), '2026-12-01T00:00:00Z');
    expect(r2.duplicates).toBe(1);
    expect(r2.status).toBe('ok');
  });
});
