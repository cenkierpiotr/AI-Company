import { describe, expect, it } from 'vitest';
import { MemoryKeyStore, runImport, type ImportedKeyStore } from '../src/index.js';

const po = { poNumber: 'PO-1' } as never;
const adapter = { listPurchaseOrders: async () => [po], listGoodsReceipts: async () => [] } as never;
const clock = { nowMs: () => 0, sleep: async () => undefined } as never;
const random = { next: () => 0.5 } as never;

describe('runImport: wyjatek store.add po udanym save nie dubluje zapisu', () => {
  it('jednorazowy blad add jest ponawiany, save wywolany raz', async () => {
    const inner = new MemoryKeyStore();
    let adds = 0;
    const store: ImportedKeyStore = { has: (k) => inner.has(k), add: async (k) => { if (++adds === 1) throw new Error('db'); await inner.add(k); } };
    const saved: Array<string | undefined> = [];
    const sink = { savePurchaseOrder: async (_p: unknown, k?: string) => { saved.push(k); }, saveGoodsReceipt: async () => undefined } as never;
    const r = await runImport({ provider: 'optima' as never, adapter, store, sink, clock, random }, '2026-01-01');
    expect(saved).toHaveLength(1);
    expect(r.imported.purchaseOrders).toBe(1);
    expect(r.failures).toHaveLength(0);
    expect(inner.keys.size).toBe(1);
  });

  it('trwaly blad add: rekord policzony, blad key_store, kolejny import wola save z tym samym kluczem', async () => {
    const store: ImportedKeyStore = { has: async () => false, add: async () => { throw new Error('db down'); } };
    const saved: Array<string | undefined> = [];
    const sink = { savePurchaseOrder: async (_p: unknown, k?: string) => { saved.push(k); }, saveGoodsReceipt: async () => undefined } as never;
    const deps = { provider: 'optima' as never, adapter, store, sink, clock, random };
    const r1 = await runImport(deps, '2026-01-01');
    await runImport(deps, '2026-01-01');
    expect(r1.imported.purchaseOrders).toBe(1);
    expect(r1.failures.map((f) => f.kind)).toEqual(['key_store']);
    expect(r1.status).toBe('partial');
    expect(saved).toHaveLength(2);
    expect(saved[0]).toBe(saved[1]);
    expect(saved[0]).toMatch(/purchase_order:PO-1$/);
  });
});

describe('runImport: atomowy claim (rownolegle instancje)', () => {
  it('dwie rownolegle instancje na wspolnym store zapisuja rekord dokladnie raz', async () => {
    const store = new MemoryKeyStore();
    const saved: Array<string | undefined> = [];
    const sink = { savePurchaseOrder: async (_p: unknown, k?: string) => { await new Promise((r) => setTimeout(r, 5)); saved.push(k); }, saveGoodsReceipt: async () => undefined } as never;
    const deps = { provider: 'optima' as never, adapter, store, sink, clock, random };
    const [a, b] = await Promise.all([runImport(deps, '2026-01-01'), runImport(deps, '2026-01-01')]);
    expect(saved).toHaveLength(1);
    expect(a.imported.purchaseOrders + b.imported.purchaseOrders).toBe(1);
    expect(a.duplicates + b.duplicates).toBe(1);
  });

  it('nieudany zapis zwalnia claim: kolejny import ponawia', async () => {
    const store = new MemoryKeyStore();
    let n = 0;
    const sink = { savePurchaseOrder: async () => { if (++n === 1) throw new Error('sink down'); }, saveGoodsReceipt: async () => undefined } as never;
    const deps = { provider: 'optima' as never, adapter, store, sink, clock, random };
    const r1 = await runImport(deps, '2026-01-01');
    expect(r1.failures).toHaveLength(1);
    expect(store.claims.size).toBe(0);
    const r2 = await runImport(deps, '2026-01-01');
    expect(r2.imported.purchaseOrders).toBe(1);
  });
});
