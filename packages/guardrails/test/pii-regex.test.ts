import { describe, expect, it } from 'vitest';
import { RegexPiiDetector, maskPii } from '../src/pii.js';

const d = new RegexPiiDetector();
const kinds = (t: string) => d.detect(t).map((m) => m.kind);

describe('RegexPiiDetector: tabela przypadkow PL', () => {
  it.each([
    ['PESEL poprawny', 'Numer 44051401359 w tekscie', ['pesel']],
    ['PESEL zla suma', 'Numer 44051401358 w tekscie', []],
    ['NIP poprawny', 'NIP 5260001246', ['nip']],
    ['NIP z myslnikami', 'NIP 526-000-12-46', ['nip']],
    ['NIP zla suma', 'NIP 5260001245', []],
    ['IBAN poprawny', 'konto PL61109010140000071219812874', ['iban']],
    ['IBAN ze spacjami', 'PL 61 1090 1014 0000 0712 1981 2874', ['iban']],
    ['IBAN zla suma', 'PL61109010140000071219812875', []],
    ['e-mail', 'pisz na jan.kowalski@example.pl pilnie', ['email']],
    ['telefon z +48', 'dzwon +48 601 234 567', ['phone']],
    ['telefon 9 cyfr', 'tel 601234567', ['phone']],
    ['zwykla liczba', 'faktura 123/2026 na kwote 15000', []],
  ] as const)('%s', (_n, text, expected) => {
    expect(kinds(text)).toEqual(expected);
  });

  it('IBAN nie jest dodatkowo oznaczany jako telefon ani NIP', () => {
    expect(kinds('PL61109010140000071219812874')).toEqual(['iban']);
  });

  it('zwraca poprawne przesuniecia', () => {
    const t = 'a 5260001246 b';
    const [m] = d.detect(t);
    expect(t.slice(m!.start, m!.end)).toBe('5260001246');
  });
});

describe('maskPii', () => {
  it('maskuje trafienia znacznikiem typu', () => {
    const t = 'PESEL 44051401359, mail a@b.pl';
    expect(maskPii(t, d.detect(t))).toBe('PESEL [PESEL], mail [EMAIL]');
  });
  it('brak trafien zostawia tekst bez zmian', () => {
    expect(maskPii('nic', [])).toBe('nic');
  });
});
