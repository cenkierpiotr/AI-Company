import { describe, expect, it } from 'vitest';
import { HardenedPiiDetector, findResidualPii, isValidCardNumber, isValidIban, isValidLuhn, normalizeForPii, sanitizePii } from '../src/index.js';

describe('HardenedPiiDetector (B5)', () => {
  const h = new HardenedPiiDetector();
  const kinds = (t: string) => h.detect(normalizeForPii(t)).map((m) => m.kind);

  it('Luhn i karty', () => {
    expect(isValidLuhn('4111111111111111')).toBe(true);
    expect(isValidLuhn('4111111111111112')).toBe(false);
    expect(isValidCardNumber('4111 1111 1111 1111')).toBe(true);
    expect(isValidCardNumber('0000000000000000')).toBe(false);
    expect(kinds('plac 4111-1111-1111-1111 dzis')).toEqual(['card']);
    expect(kinds('numer 4111 1111 1111 1112')).toEqual([]);
  });
  it('IBAN dowolnego kraju i PL bez prefiksu', () => {
    expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
    expect(isValidIban('DE89 3704 0044 0532 0130 01')).toBe(false);
    expect(kinds('IBAN GB82 WEST 1234 5698 7654 32')).toEqual(['iban']);
    expect(kinds('61 1090 1014 0000 0712 1981 2874')).toEqual(['iban']);
  });
  it('PESEL z separatorami tylko z poprawną sumą', () => {
    expect(kinds('440-514-013-59')).toEqual(['pesel']);
    expect(kinds('44 05 14 01359')).toEqual(['pesel']);
    expect(kinds('440514013-58')).toEqual([]);
  });
  it('etykieta + numer maskowane nawet bez poprawnej sumy', () => {
    expect(kinds('PESEL: 12345678901')).toEqual(['pesel']);
    expect(sanitizePii('PESEL: 12345678901 ok').text).toBe('PESEL: [PESEL] ok');
  });
  it('e-mail [at]/[dot], cyfry pełnej szerokości i znaki zerowej szerokości po normalizacji', () => {
    expect(kinds('jan.kowalski [at] example [dot] com')).toEqual(['email']);
    expect(normalizeForPii('４４０５１４０１３５９')).toBe('44051401359');
    expect(sanitizePii('p ４４０５１４０１３５９ x').text).toBe('p [PESEL] x');
    expect(sanitizePii('4​4051401359').text).toBe('[PESEL]');
  });
  it('findResidualPii: po maskowaniu czysto, surowy tekst trafia na listę', () => {
    expect(findResidualPii(sanitizePii('mail a@b.pl i karta 4111111111111111').text)).toEqual([]);
    expect(findResidualPii('karta 4111111111111111')).toEqual(['card']);
  });
  it('brak fałszywych trafień na typowych liczbach', () => {
    expect(kinds('Faktura FV/2026/12/0001 na 1500,00 zł, zamówienie 202612070001')).toEqual([]);
    expect(kinds('ID 123e4567-e89b-12d3-a456-426614174000')).toEqual([]);
  });
});
