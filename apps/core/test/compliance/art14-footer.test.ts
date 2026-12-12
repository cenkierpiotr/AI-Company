import { describe, expect, it } from 'vitest';
import { buildArt14Footer } from '../../src/compliance/art14-footer.js';

const base = {
  controllerName: 'Firma Testowa Sp. z o.o.',
  controllerContact: 'rodo@firma-testowa.example',
  sourceDescription: 'publiczny rejestr przedsiebiorcow (CEIDG)',
  legalBasis: 'legitimate_interest' as const,
  retentionDays: 90,
  unsubscribeUrl: 'https://app.example/u/abc123',
};

describe('stopka art. 14 RODO', () => {
  it('zawiera administratora, zrodlo danych, podstawe, retencje, prawa i link wypisania', () => {
    const f = buildArt14Footer(base);
    expect(f).toContain('Firma Testowa Sp. z o.o.');
    expect(f).toContain('rodo@firma-testowa.example');
    expect(f).toContain('CEIDG');
    expect(f).toMatch(/art\. 6 ust\. 1 lit\. f/);
    expect(f).toContain('90 dni');
    expect(f).toMatch(/sprzeciw/i);
    expect(f).toMatch(/UODO/);
    expect(f).toContain('https://app.example/u/abc123');
    expect(f).toMatch(/STOP/);
  });

  it('podstawa zgoda mapuje na art. 6 ust. 1 lit. a', () => {
    expect(buildArt14Footer({ ...base, legalBasis: 'consent' })).toMatch(/art\. 6 ust\. 1 lit\. a/);
  });

  it('wymaga linku https i niepustych pol; brak em-dash', () => {
    expect(() => buildArt14Footer({ ...base, unsubscribeUrl: 'http://x/u/1' })).toThrow();
    expect(() => buildArt14Footer({ ...base, sourceDescription: ' ' })).toThrow();
    expect(() => buildArt14Footer({ ...base, retentionDays: 0 })).toThrow();
    expect(buildArt14Footer(base)).not.toContain('—');
  });
});
