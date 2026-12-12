import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROCESSING_ACTIVITIES, renderRopaMarkdown } from '../../src/compliance/processing-registry.js';
import { ACCOUNTING_MIN_RETENTION_DAYS, PAYROLL_MIN_RETENTION_DAYS } from '../../src/compliance/retention-minimums.js';

const DOC = resolve(__dirname, '../../../../docs/compliance/ropa.md');

describe('ROPA generowana z rejestru', () => {
  it('dokument docs/compliance/ropa.md jest zgodny z rejestrem', () => {
    const generated = renderRopaMarkdown();
    if (process.env['UPDATE_ROPA'] === '1') writeFileSync(DOC, generated);
    expect(readFileSync(DOC, 'utf8')).toBe(generated);
  });

  it('id unikalne, kazda czynnosc ma retencje i srodki', () => {
    const ids = PROCESSING_ACTIVITIES.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of PROCESSING_ACTIVITIES) {
      expect(a.retention.length, a.id).toBeGreaterThan(3);
      expect(a.securityMeasures.length, a.id).toBeGreaterThan(3);
      expect(a.dataSubjects.length, a.id).toBeGreaterThan(0);
    }
  });

  it('retencje placowe i ksiegowe w rejestrze nie schodza ponizej minimow', () => {
    const by = (id: string) => PROCESSING_ACTIVITIES.find((a) => a.id === id);
    expect(by('ROPA-02')?.retentionMinDays).toBeGreaterThanOrEqual(ACCOUNTING_MIN_RETENTION_DAYS);
    expect(by('ROPA-06')?.retentionMinDays).toBeGreaterThanOrEqual(PAYROLL_MIN_RETENTION_DAYS);
  });

  it('brak em-dash w wygenerowanym dokumencie', () => {
    expect(renderRopaMarkdown()).not.toContain('—');
  });
});
