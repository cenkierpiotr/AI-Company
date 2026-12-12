import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { type MatchInput, match3way, parseTolerancesConfig } from '../../src/p2p/match3way.js';

const cfg = parseTolerancesConfig(JSON.parse(readFileSync(new URL('../../../../config/tolerances.json', import.meta.url), 'utf8')));
const cases = readFileSync(new URL('../../../../packages/testing/p2p/match-cases.jsonl', import.meta.url), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { id: string; input: MatchInput; expected: { result: string; fields: string[]; missing: string[] } });

describe('korpus 100 przypadkow', () => {
  it('ma 100 przypadkow', () => expect(cases.length).toBe(100));
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const r = match3way(c.input, cfg);
    expect(r.result).toBe(c.expected.result);
    expect([...new Set(r.mismatches.map((m) => m.field))].sort()).toEqual([...c.expected.fields].sort());
    expect(r.missing).toEqual(c.expected.missing);
  });
  it('brak PO lub przyjecia nigdy nie daje ok', () => {
    for (const c of cases.filter((x) => x.expected.result === 'missing_doc')) expect(match3way(c.input, cfg).result).toBe('missing_doc');
  });
});

describe('konfiguracja tolerancji', () => {
  it('wymaga kategorii default i ma wersje', () => {
    expect(cfg.version).toBeTruthy();
    expect(() => parseTolerancesConfig({ version: 'x', categories: {} })).toThrow();
  });
  it('nieznana kategoria daje default', () => {
    const c = cases[0] as (typeof cases)[number];
    expect(match3way({ ...c.input, category: 'nie-ma' }, cfg).category).toBe('default');
  });
});

const H = 'c'.repeat(64);
function build(poQty: number, invQty: number, grQty: number, poPrice: number, invPrice: number, net: number): MatchInput {
  return {
    invoice: { currency: 'PLN', netMinor: net, supplierNipHash: H, lines: [{ sku: 'S', qty: String(invQty), unit: 'szt', unitPriceMinor: invPrice }] },
    po: { poNumber: 'P', supplierNipHash: H, currency: 'PLN', lines: [{ sku: 'S', qty: String(poQty), unit: 'szt', unitPriceMinor: poPrice }] },
    receipts: [{ poNumber: 'P', lines: [{ sku: 'S', qty: String(grQty), unit: 'szt' }] }],
  };
}

describe('wlasnosci (fast-check)', () => {
  const tol = cfg.categories['default'] as { qty_pct_bp: number; price_pct_bp: number };

  it('ilosc i cena w granicach tolerancji daje ok', () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 100000 }), fc.integer({ min: 100, max: 1_000_000 }), fc.double({ min: 0, max: 1, noNaN: true }), (q, p, f) => {
        const dq = Math.floor((q * tol.qty_pct_bp * f) / 10000);
        const invQty = q + dq;
        const dp = Math.floor((p * tol.price_pct_bp * f) / 10000);
        const invPrice = p + dp;
        // netto faktury zgodne z liniami; odchylenie wzgledne ceny w granicach
        const net = invQty * invPrice;
        const r = match3way(build(q, invQty, invQty, p, invPrice, net), cfg);
        expect(r.mismatches).toEqual([]);
        expect(r.result).toBe('ok');
      }),
      { numRuns: 300 },
    );
  });

  it('ilosc powyzej progu zawsze mismatch', () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 100000 }), fc.integer({ min: 1, max: 1000 }), (q, extra) => {
        const over = Math.floor((q * tol.qty_pct_bp) / 10000) + extra;
        const r = match3way(build(q, q + over, q + over, 1000, 1000, (q + over) * 1000), cfg);
        expect(r.result).toBe('mismatch');
        expect(r.mismatches.some((m) => m.field === 'qty_po')).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('cena powyzej progu zawsze mismatch', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1000 }), fc.integer({ min: 10_000, max: 1_000_000 }), fc.integer({ min: 1, max: 5000 }), (q, p, extra) => {
        const invPrice = p + Math.floor((p * tol.price_pct_bp) / 10000) + extra;
        const r = match3way(build(q, q, q, p, invPrice, q * invPrice), cfg);
        expect(r.result).toBe('mismatch');
        expect(r.mismatches.some((m) => m.field === 'price')).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('przemiennosc kolejnosci pozycji (faktura, PO, przyjecie)', () => {
    const lineArb = fc.record({ sku: fc.constantFrom('A', 'B', 'C'), qty: fc.integer({ min: 1, max: 50 }), price: fc.integer({ min: 100, max: 5000 }) });
    fc.assert(
      fc.property(fc.array(lineArb, { minLength: 1, maxLength: 6 }), fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 20000 }), fc.integer({ min: 0, max: 1000 }), (ls, shift, dNet, seed) => {
        const toInv = ls.map((l) => ({ sku: l.sku, qty: String(l.qty + (seed % 3)), unit: 'szt', unitPriceMinor: l.price }));
        const toPo = ls.map((l) => ({ sku: l.sku, qty: String(l.qty), unit: 'szt', unitPriceMinor: l.price }));
        const toGr = ls.map((l) => ({ sku: l.sku, qty: String(l.qty), unit: 'szt' }));
        const net = toInv.reduce((s, l) => s + Number(l.qty) * l.unitPriceMinor, 0) + dNet;
        const mk = (rot: number): MatchInput => {
          const r = <T>(a: T[]): T[] => a.map((_, i) => a[(i + rot) % a.length] as T);
          return {
            invoice: { currency: 'PLN', netMinor: net, supplierNipHash: H, lines: r(toInv) },
            po: { poNumber: 'P', supplierNipHash: H, currency: 'PLN', lines: r(toPo).reverse() },
            receipts: [{ poNumber: 'P', lines: r(toGr) }],
          };
        };
        expect(match3way(mk(shift), cfg)).toEqual(match3way(mk(0), cfg));
      }),
      { numRuns: 300 },
    );
  });
});

describe('zakres liczb', () => {
  it('duze kwoty bez utraty precyzji (bigint, bez float)', () => {
    const q = 99_999_999;
    const p = 9_007_199_254; // iloczyn przekracza 2^53
    const r = match3way(build(q, q, q, p, p, Number.MAX_SAFE_INTEGER), cfg);
    expect(r.result).toBe('mismatch');
    expect(r.mismatches.map((m) => m.field)).toEqual(['amount']);
  });
  it('ulamkowe ilosci i niepoprawne dane daja mismatch, nie wyjatek', () => {
    const i = build(10, 10, 10, 100, 100, 1000);
    expect(match3way({ ...i, invoice: { ...i.invoice, lines: [{ sku: 'S', qty: '1e3', unit: 'szt', unitPriceMinor: 100 }] } }, cfg).result).toBe('mismatch');
    expect(match3way({ ...i, invoice: { ...i.invoice, lines: [{ sku: 'S', qty: '10', unit: 'szt', unitPriceMinor: 1.5 }] } }, cfg).result).toBe('mismatch');
    expect(match3way({ ...i, invoice: { ...i.invoice, lines: [{ sku: 'S', qty: '10.5', unit: 'szt', unitPriceMinor: 100 }] } }, cfg).mismatches.length).toBeGreaterThan(0);
  });
});
