import { describe, expect, it } from 'vitest';
import {
  BASELINE_MIN_SAMPLES,
  InMemoryBaselineStore,
  importBaselineCsv,
  summarizeBaseline,
} from '../../src/metrics/baseline.js';

const HEAD = 'invoice_ref,started_at,finished_at,person,steps';
const row = (ref: string, s: string, f: string, p = 'P1', steps = 'odczyt:60;wpis:120'): string =>
  `${ref},${s},${f},${p},${steps}`;

describe('import pomiaru bazowego (CSV)', () => {
  it('importuje poprawne wiersze i parsuje kroki', async () => {
    const store = new InMemoryBaselineStore();
    const csv = [HEAD, row('F-001', '2026-12-01T08:00:00Z', '2026-12-01T08:03:00Z')].join('\n');
    const r = await importBaselineCsv(csv, store);
    expect(r).toMatchObject({ total: 1, imported: 1, duplicate: 0, errors: [] });
    const [b] = await store.list();
    expect(b?.durationSeconds).toBe(180);
    expect(b?.steps).toEqual([
      { name: 'odczyt', seconds: 60 },
      { name: 'wpis', seconds: 120 },
    ]);
  });

  it('idempotencja: ponowny import tego samego pliku nie dubluje', async () => {
    const store = new InMemoryBaselineStore();
    const csv = [HEAD, row('F-001', '2026-12-01T08:00:00Z', '2026-12-01T08:03:00Z')].join('\n');
    await importBaselineCsv(csv, store);
    const r = await importBaselineCsv(csv, store);
    expect(r).toMatchObject({ imported: 0, duplicate: 1 });
    expect(await store.list()).toHaveLength(1);
  });

  it('odrzuca PII: adres e-mail lub spacje w person i invoice_ref', async () => {
    const store = new InMemoryBaselineStore();
    const csv = [
      HEAD,
      row('F-002', '2026-12-01T08:00:00Z', '2026-12-01T08:01:00Z', 'jan@firma.pl'),
      row('Jan Kowalski', '2026-12-01T08:00:00Z', '2026-12-01T08:01:00Z'),
    ].join('\n');
    const r = await importBaselineCsv(csv, store);
    expect(r.imported).toBe(0);
    expect(r.errors.map((e) => e.field).sort()).toEqual(['invoice_ref', 'person']);
    expect(JSON.stringify(r.errors)).not.toContain('jan@firma.pl');
  });

  it('odrzuca koniec przed poczatkiem, zly naglowek i zla date', async () => {
    const store = new InMemoryBaselineStore();
    const bad = await importBaselineCsv([HEAD, row('F-3', '2026-12-01T09:00:00Z', '2026-12-01T08:00:00Z')].join('\n'), store);
    expect(bad.errors[0]).toMatchObject({ line: 2, field: 'finished_at' });
    const date = await importBaselineCsv([HEAD, row('F-4', 'wczoraj', '2026-12-01T08:00:00Z')].join('\n'), store);
    expect(date.errors[0]).toMatchObject({ field: 'started_at' });
    await expect(importBaselineCsv('a,b\n1,2', store)).rejects.toThrow(/naglowek/i);
  });

  it('podsumowanie: mediana i progu 30 pomiarow', async () => {
    const store = new InMemoryBaselineStore();
    const lines = [HEAD];
    for (let i = 0; i < 30; i++) {
      const end = new Date(Date.UTC(2026, 11, 1, 8, 0, 0) + (60 + i) * 1000).toISOString();
      lines.push(row(`F-${i}`, '2026-12-01T08:00:00Z', end));
    }
    await importBaselineCsv(lines.join('\n'), store);
    const s = summarizeBaseline(await store.list());
    expect(BASELINE_MIN_SAMPLES).toBe(30);
    expect(s.count).toBe(30);
    expect(s.meetsMinimum).toBe(true);
    expect(s.medianSeconds).toBe(74.5);
    expect(summarizeBaseline([]).meetsMinimum).toBe(false);
    expect(summarizeBaseline([]).medianSeconds).toBeNull();
  });
});
