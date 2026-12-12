import { describe, expect, it } from 'vitest';
import { createLogger, redactString, redactValue } from '../../src/logging/logger.js';

describe('redakcja PII w logach', () => {
  it('maskuje maile, telefony, PESEL, NIP i tokeny w tekście', () => {
    const s = redactString('jan.kowalski@firma.pl tel +48 501 234 567 PESEL 44051401359 NIP 5260250995 NIP 526-025-09-95 Bearer abcdef1234567890 jwt eyJhbGciOi.eyJzdWIiOiIx.sig_abc');
    expect(s).not.toMatch(/jan\.kowalski|501|44051401359|5260250995|526-025|abcdef1234567890|eyJhbGci/);
    expect(s).toContain('[REDACTED]');
  });
  it('nie rusza zwykłego tekstu i krótkich liczb', () => {
    expect(redactString('zadanie 42 gotowe, kwota 1234')).toBe('zadanie 42 gotowe, kwota 1234');
  });
  it('maskuje wrażliwe klucze i zagnieżdżone nagłówki Authorization', () => {
    const o = redactValue({ headers: { authorization: 'Bearer xyz', host: 'a' }, password: 'p', note: 'mail a@b.pl' }) as Record<string, unknown>;
    expect(JSON.stringify(o)).not.toMatch(/Bearer xyz|"p"|a@b\.pl/);
    expect((o['headers'] as Record<string, string>)['host']).toBe('a');
  });
  it('logger nie zapisuje PII do strumienia', () => {
    const lines: string[] = [];
    const log = createLogger({ destination: { write: (c) => void lines.push(c) } });
    log.warn('klient jan@x.pl dzwonił z 501234567', { req: { headers: { authorization: 'Bearer tajnytoken123' } }, pesel: '44051401359' });
    const out = lines.join('');
    expect(out).not.toMatch(/jan@x\.pl|501234567|tajnytoken123|44051401359/);
    expect(out).toContain('[REDACTED]');
  });
});
