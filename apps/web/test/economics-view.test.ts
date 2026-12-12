import { describe, expect, it } from 'vitest';
import { economicsRows, formatMinor, formatSeconds, type EconomicsDto } from '../src/metrics/economics.js';

const dto: EconomicsDto = {
  report: {
    invoices: 3,
    costPerInvoiceMinor: 125,
    medianSecondsPerDecision: 42.4,
    medianHumanSecondsPerInvoice: 90,
    uneditedRate: 2 / 3,
    timeSavedVsBaseline: 0.25,
  },
  baseline: { count: 12, meetsMinimum: false, medianSeconds: 120, meanSeconds: 130 },
};

describe('widok ekonomii', () => {
  it('formatuje grosze jako zlote i sekundy', () => {
    expect(formatMinor(125)).toBe('1,25 zł');
    expect(formatMinor(null)).toBe('brak danych');
    expect(formatSeconds(42.4)).toBe('42 s');
    expect(formatSeconds(125)).toBe('2 min 5 s');
    expect(formatSeconds(null)).toBe('brak danych');
  });

  it('buduje wiersze: koszt na fakture, czas na decyzje, baza z ostrzezeniem o progu', () => {
    const rows = economicsRows(dto);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Koszt na fakturę']).toBe('1,25 zł');
    expect(byLabel['Mediana czasu na decyzję']).toBe('42 s');
    expect(byLabel['Zatwierdzenia bez edycji']).toBe('67%');
    expect(byLabel['Oszczędność czasu wobec bazy']).toBe('25%');
    expect(byLabel['Pomiar bazowy']).toBe('12 z 30 (za mało)');
  });
});
