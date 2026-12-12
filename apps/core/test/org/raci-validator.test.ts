import { describe, expect, it } from 'vitest';
import {
  assertProcessActivatable,
  raciMatrix,
  validateRaci,
  type PositionDirectory,
  type ProcessRaciInput,
  type RaciEntry,
} from '../../src/org/raci.js';
import { parseJobCard, validateJobCard, type JobCard } from '../../src/org/job-cards.js';
import { jobCardToPdf } from '../../src/org/job-card-pdf.js';

const PROC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const H1 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
const H2 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002';
const AG = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003';
const UNKNOWN = 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ff';

const dir: PositionDirectory = {
  kindOf: (id) => (id === H1 || id === H2 ? 'human' : id === AG ? 'agent' : null),
};

const e = (positionId: string, role: RaciEntry['role']): RaciEntry => ({ processDefId: PROC, positionId, role });
const input = (entries: RaciEntry[], sig = false): ProcessRaciInput => ({
  processDefId: PROC,
  requiresHumanSignature: sig,
  entries,
});

describe('validateRaci', () => {
  it('R + A przechodzi', () => {
    expect(validateRaci(input([e(AG, 'R'), e(H1, 'A')]), dir).ok).toBe(true);
  });

  it('brak A: RACI_INVALID', () => {
    const r = validateRaci(input([e(H1, 'R'), e(H2, 'C')]), dir);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('RACI_INVALID');
  });

  it('dwa A: blad', () => {
    const r = validateRaci(input([e(H1, 'R'), e(H1, 'A'), e(H2, 'A')]), dir);
    expect(r.error?.code).toBe('RACI_INVALID');
  });

  it('brak R: blad', () => {
    expect(validateRaci(input([e(H1, 'A')]), dir).ok).toBe(false);
  });

  it('agent jako A z podpisem czlowieka: blad, bez podpisu ok', () => {
    const entries = [e(H1, 'R'), e(AG, 'A')];
    expect(validateRaci(input(entries, true), dir).ok).toBe(false);
    expect(validateRaci(input(entries, false), dir).ok).toBe(true);
  });

  it('nieznana pozycja: blad', () => {
    expect(validateRaci(input([e(H1, 'R'), e(UNKNOWN, 'A')]), dir).ok).toBe(false);
  });

  it('wpis obcego procesu i zla rola: blad', () => {
    const foreign: RaciEntry = { processDefId: 'x', positionId: H1, role: 'R' };
    expect(validateRaci(input([foreign, e(H1, 'A')]), dir).ok).toBe(false);
    const bad = { processDefId: PROC, positionId: H1, role: 'Z' } as unknown as RaciEntry;
    expect(validateRaci(input([bad, e(H1, 'R'), e(H1, 'A')]), dir).ok).toBe(false);
  });
});

describe('assertProcessActivatable', () => {
  it('null gdy ok', () => {
    expect(assertProcessActivatable(input([e(H1, 'R'), e(H2, 'A')]), dir)).toBeNull();
  });

  it('proces bez wlasciciela: Actionable Error z fix_hint', () => {
    const err = assertProcessActivatable(input([e(H1, 'R')]), dir);
    expect(err?.code).toBe('RACI_INVALID');
    expect(err?.fix_hint.length).toBeGreaterThan(0);
    expect(err?.field_errors?.some((f) => f.field === 'A')).toBe(true);
  });
});

describe('raciMatrix', () => {
  it('jest deterministyczna', () => {
    const entries: RaciEntry[] = [
      { processDefId: 'p2', positionId: 'b', role: 'I' },
      { processDefId: 'p1', positionId: 'a', role: 'R' },
      { processDefId: 'p2', positionId: 'a', role: 'A' },
      { processDefId: 'p1', positionId: 'a', role: 'C' },
    ];
    const m1 = raciMatrix(entries);
    const m2 = raciMatrix([...entries].reverse());
    expect(m1).toEqual(m2);
    expect(m1.processes).toEqual(['p1', 'p2']);
    expect(m1.positions).toEqual(['a', 'b']);
    expect(m1.cells['p1']!['a']).toEqual(['C', 'R']);
    expect(m1.cells['p1']!['b']).toEqual([]);
  });
});

function card(): JobCard {
  return {
    positionId: H1,
    positionTitle: 'Kierownik zakup\u00f3w',
    scope: 'Zakupy i dostawcy (test)',
    responsibilities: ['Planowanie zakup\u00f3w', 'Rozliczenia'],
    permissions: ['zatwierdzanie zamowien'],
    approvalThresholds: [{ action: 'zamowienie', maxAmount: 5000, currency: 'PLN' }],
    kpis: [{ name: 'terminowosc', target: '95%' }],
    version: 1,
  };
}

describe('karta stanowiskowa', () => {
  it('odrzuca pole oceny osoby (rating)', () => {
    expect(() => parseJobCard({ ...card(), rating: 5 })).toThrow();
    const r = validateJobCard({ ...card(), rating: 5 });
    expect(r.ok).toBe(false);
  });

  it('poprawna karta przechodzi', () => {
    expect(validateJobCard(card()).ok).toBe(true);
  });

  it('PDF: naglowek, EOF, xref pod offsetem startxref', () => {
    const pdf = Buffer.from(jobCardToPdf(card()));
    const s = pdf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.endsWith('%%EOF\n')).toBe(true);
    expect(s).toContain('Zakupy i dostawcy');
    expect(s).toContain('Kierownik zakupow');
    const off = Number(/startxref\n(\d+)\n/.exec(s)![1]);
    expect(pdf.subarray(off, off + 4).toString('latin1')).toBe('xref');
    const o1 = Number(/xref\n0 6\n.{20}(\d{10})/s.exec(s)![1]);
    expect(pdf.subarray(o1, o1 + 7).toString('latin1')).toBe('1 0 obj');
  });
});
