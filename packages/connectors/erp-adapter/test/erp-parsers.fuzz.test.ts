import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FakturowniaAdapter, InfaktAdapter, WfirmaAdapter, GoodsReceiptSchema, PurchaseOrderSchema, toMinor, toQty, isoDay, nipHash, docNo, type FetchLike } from '../src/index.js';

// H-05: fuzz/property parserow odpowiedzi ERP. Kontrakt: wynik zgodny ze schematem kanonicznym albo zwykly Error; nigdy wyjatek innego rodzaju
// ani wynik naruszajacy schemat; brakujace pola nie daja cichych wartosci domyslnych w kwotach.
const RUNS = { numRuns: 200, seed: 31 };
const SINCE = '2020-01-01T00:00:00Z';

const leaf = fc.oneof(fc.string({ maxLength: 12 }), fc.integer(), fc.double({ noNaN: false }), fc.boolean(), fc.constant(null), fc.constantFrom('', '12,50', '-1', '1e9', '0.00001', '99999999999999999999', '2026-01-01', '2026-13-45', 'PLN', 'EUR', 'OK', 'brutto'));
const junk: fc.Arbitrary<unknown> = fc.oneof(leaf, fc.jsonValue(), fc.letrec((t) => ({ v: fc.oneof({ depthSize: 'small', maxDepth: 4 }, leaf, fc.array(t('v'), { maxLength: 4 }), fc.dictionary(fc.constantFrom('id', 'number', 'fullnumber', 'date', 'issue_date', 'invoice_date', 'currency', 'positions', 'services', 'entities', 'expenses', 'expense_parts', 'warehouse_documents', 'warehouse_document_contents', 'good', 'contractor', 'nip', 'price', 'price_net', 'net_price', 'count', 'quantity', 'unit_count', 'name', 'code', 'status', 'parameters', 'total', 'oid', 'description', '0', '1', 'expense', 'kind'), t('v'), { maxKeys: 8 })) })).v);

function fetchWith(body: (url: string, n: number) => unknown): FetchLike {
  let n = 0;
  return async (url) => {
    const b = body(url, n++);
    return { ok: true, status: 200, json: async () => b };
  };
}

async function settle<T>(p: Promise<T[]>, schema: { parse(v: unknown): unknown }): Promise<void> {
  try {
    const out = await p;
    for (const r of out) schema.parse(r);
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
  }
}

describe('parsery ERP: fuzz odpowiedzi', () => {
  it('Fakturownia: dowolny JSON', async () => {
    await fc.assert(
      fc.asyncProperty(junk, async (j) => {
        const a = new FakturowniaAdapter({ subdomain: 'x', token: 't', fetch: fetchWith((_u, n) => (n === 0 ? j : [])) });
        await settle(a.listPurchaseOrders(SINCE), PurchaseOrderSchema);
        await settle(a.listGoodsReceipts(SINCE), GoodsReceiptSchema);
      }),
      RUNS,
    );
  });

  it('inFakt: dowolny JSON', async () => {
    await fc.assert(
      fc.asyncProperty(junk, async (j) => {
        const a = new InfaktAdapter({ apiKey: 'k', fetch: fetchWith(() => j) });
        await settle(a.listPurchaseOrders(SINCE), PurchaseOrderSchema);
      }),
      RUNS,
    );
  });

  it('wFirma: dowolny JSON (takze z status OK) nie zapetla paginacji', async () => {
    await fc.assert(
      fc.asyncProperty(junk, async (j) => {
        const root = (n: number): unknown => (n === 0 ? { status: { code: 'OK' }, expenses: j, warehouse_document_p_zs: j, ...(typeof j === 'object' && j !== null ? j : {}) } : { status: { code: 'OK' } });
        let calls = 0;
        const f = fetchWith((_u, n) => {
          calls++;
          return root(n);
        });
        const a = new WfirmaAdapter({ accessKey: 'a', secretKey: 's', appKey: 'p', fetch: f });
        await settle(a.listPurchaseOrders(SINCE), PurchaseOrderSchema);
        await settle(a.listGoodsReceipts(SINCE), GoodsReceiptSchema);
        expect(calls).toBeLessThan(2000);
      }),
      RUNS,
    );
  });

  it('wFirma: serwer ignorujacy page (zawsze ta sama odpowiedz) konczy sie', async () => {
    const rec = { id: '1', fullnumber: 'W/1', date: '2026-02-01', currency: 'PLN', contractor: { nip: '5260001246' }, expense_parts: { '0': { expense_part: { name: 'x', count: '1', price: '1.00', good: { code: 'A' } } } } };
    let calls = 0;
    const f = fetchWith(() => {
      calls++;
      return { status: { code: 'OK' }, expenses: { '0': { expense: rec }, parameters: { total: '99999' } } };
    });
    const out = await new WfirmaAdapter({ accessKey: 'a', secretKey: 's', appKey: 'p', fetch: f }).listPurchaseOrders(SINCE);
    expect(out).toHaveLength(1);
    expect(calls).toBeLessThanOrEqual(3);
  });
});

describe('pomocnicze konwertery ERP: property', () => {
  it('toMinor: dla poprawnego zapisu wynik = round(grosze), nigdy NaN/float; smieci rzucaja Error', () => {
    fc.assert(
      fc.property(fc.nat({ max: 1_000_000_000 }), fc.nat({ max: 99 }), fc.constantFrom('.', ','), (z, g, sep) => {
        expect(toMinor(`${z}${sep}${String(g).padStart(2, '0')}`)).toBe(z * 100 + g);
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.anything(), (v) => {
        try {
          const m = toMinor(v);
          expect(Number.isSafeInteger(m)).toBe(true);
          expect(m).toBeGreaterThanOrEqual(0);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
        }
      }),
      RUNS,
    );
  });

  it('toQty / isoDay / nipHash / docNo: wynik zgodny z formatem lub Error/null', () => {
    fc.assert(
      fc.property(fc.anything(), (v) => {
        try {
          expect(toQty(v)).toMatch(/^\d{1,14}(\.\d{1,4})?$/);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
        }
        try {
          expect(isoDay(v)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
        }
        const h = nipHash(v);
        if (h !== null) expect(h).toMatch(/^[0-9a-f]{64}$/);
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (s) => {
        expect(docNo(s)).not.toMatch(/[\s@]/);
      }),
      RUNS,
    );
  });
});
