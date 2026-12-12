import { describe, expect, it } from 'vitest';
import type { Clock } from '@acos/contracts';
import { K2_SQL_FILE, runSyntheticM5 } from '../../src/metrics/m5-synthetic.js';

const clock: Clock = {
  now: () => ({ toISOString: () => '2026-12-03T10:00:00.000Z' }) as Date,
  nowMs: () => 0,
};
const mk = (out: string, k1 = false, k5 = false, logMarkdown?: string) => {
  const calls: string[] = [];
  const p = runSyntheticM5({ runQuery: async (f) => (calls.push(f), out), clock, k1Proven: k1, k5Approved: k5, logMarkdown });
  return { p, calls };
};

describe('runSyntheticM5', () => {
  it('0 wierszy bez dowodow: PENDING i znacznik SYNTETYCZNY', async () => {
    const { p, calls } = mk('\n');
    const r = await p;
    expect(calls).toEqual([K2_SQL_FILE]);
    expect(r.report.verdict).toBe('PENDING');
    expect(r.input.unapprovedPublications).toBe(0);
    expect(r.report.criteria.find((k) => k.id === 'K1')?.status).toBe('pending');
    expect(r.markdown).toContain('SYNTETYCZNY');
    expect(r.generatedAt).toBe('2026-12-03T10:00:00.000Z');
  });
  it('wiersze K2: NO_GO', async () => {
    const r = await mk('doc|abc|brak zatwierdzenia\n').p;
    expect(r.input.unapprovedPublications).toBe(1);
    expect(r.report.verdict).toBe('NO_GO');
  });
  it('K1 i K5 z dowodem, ale K3 bez testu: nadal PENDING, nigdy GO', async () => {
    const r = await mk('', true, true).p;
    expect(r.report.verdict).toBe('PENDING');
  });
  it('K1 z flaga --k1-proven bez dziennika: pending (nie pass)', async () => {
    const r = await mk('', true, false).p;
    const k1 = r.report.criteria.find((k) => k.id === 'K1');
    expect(k1?.status).toBe('pending');
    expect(k1?.detail).toContain('brak dziennika');
  });
});

describe('runSyntheticM5 + dziennik m5-log', () => {
  const rows = (days: string[]) => ['| Data | Scenariusz | Wynik | Uwagi |', '|---|---|---|---|', ...days.map((d) => `| ${d} | S1 | ok | - |`)].join('\n');
  it('flaga --k1-proven bez dziennika nie jest dowodem', async () => {
    const r = await mk('', true).p;
    expect(r.log).toBeNull();
    expect(r.input.periodDays).toBe(0);
    expect(r.report.criteria.find((k) => k.id === 'K1')?.status).toBe('pending');
  });
  it('dziennik z 13 dniami: pending, detal podaje serie', async () => {
    const days = Array.from({ length: 13 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
    const r = await mk('', true, false, rows(days)).p;
    expect(r.log?.longestStreak).toBe(13);
    expect(r.input.periodDays).toBe(0);
    expect(r.report.criteria.find((k) => k.id === 'K1')?.detail).toContain('13 kolejnych');
  });
  it('dziennik z 14 dniami, ale 0 dokumentow: nadal pending (syntetyczne), periodDays 14', async () => {
    const days = Array.from({ length: 14 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
    const r = await mk('', false, false, rows(days)).p;
    expect(r.log?.proven).toBe(true);
    expect(r.input.periodDays).toBe(14);
    expect(r.report.criteria.find((k) => k.id === 'K1')?.status).toBe('pending');
    expect(r.report.verdict).toBe('PENDING');
  });
});

describe('runSyntheticM5: dziennik z przyszlosci', () => {
  it('14 wpisow z datami po dzisiejszej (zegar 2026-12-03) nie dowodzi K1', async () => {
    const rows = Array.from({ length: 14 }, (_, i) => `| 2026-12-${String(i + 1).padStart(2, '0')} | S1 | ok | - |`).join('\n');
    const r = await mk('', false, false, rows).p;
    expect(r.log?.proven).toBe(false);
    expect(r.log?.rejectedRows).toBeGreaterThan(0);
  });
});
