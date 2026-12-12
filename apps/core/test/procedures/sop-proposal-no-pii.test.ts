import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIFF_KEYS, EVIDENCE_KEYS, detectProposals, type SopSignal } from '../../src/procedures/improvement.js';
import { H1, PROC, V1, ev } from './sop-fakes.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) => readFileSync(join(here, rel), 'utf8');

// Test statyczny pol: evidence/diff dopuszczaja tylko identyfikatory, liczniki, daty i kody.
describe('evidence propozycji SOP bez danych osobowych', () => {
  const PII_LIKE = /(name|nazw|imie|email|mail|phone|tel|pesel|person|author|user|text|content|body|comment)/i;
  it('lista dozwolonych pol evidence i diff nie zawiera pol osobowych ani tresciowych', () => {
    for (const k of [...EVIDENCE_KEYS, ...DIFF_KEYS]) expect(k).not.toMatch(PII_LIKE);
  });
  it('wygenerowana propozycja ma tylko dozwolone pola, a wartosci to uuid/liczby/kody/daty', () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const sigs: SopSignal[] = [1, 2, 3, 4, 5].map((n) => ({
      eventId: ev(n), kind: 'rejection', procedureId: PROC, stepNo: 1, changeCode: 'facts', at: new Date(now.getTime() - n * 3600_000),
    }));
    const p = detectProposals(sigs, now, new Map([[PROC, V1]]))[0]!;
    expect(Object.keys(p.evidence).sort()).toEqual([...EVIDENCE_KEYS].sort());
    expect(Object.keys(p.diff).sort()).toEqual([...DIFF_KEYS].sort());
    expect(JSON.stringify(p)).not.toContain(H1);
  });
  it('SopSignal nie ma pola identyfikujacego osobe (statycznie w zrodle)', () => {
    const src = read('../../src/procedures/improvement.ts');
    const iface = src.match(/export interface SopSignal \{([\s\S]*?)\n\}/)![1]!;
    expect(iface.replace(/\/\*\*[\s\S]*?\*\//g, '')).not.toMatch(/person|author|user|email|name/i);
  });
  it('migracja sop_proposals nie ma kolumn tekstowych poza status', () => {
    const sql = read('../../../../packages/db/migrations/0133_sop_proposals.sql').replace(/--.*$/gm, '');
    const cols = [...sql.matchAll(/^\s+(\w+)\s+(?:text|varchar|citext)\b/gm)].map((m) => m[1]);
    expect(cols).toEqual(['status']);
  });
});
