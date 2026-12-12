export type PiiKind = 'card' | 'pesel' | 'nip' | 'iban' | 'email' | 'phone' | 'regon' | 'id_card' | 'address' | 'person';

export interface PiiMatch {
  kind: PiiKind;
  start: number;
  end: number;
}

/** Interfejs detektora PII; adapter Presidio (M1) implementuje to samo. */
export interface PiiDetector {
  detect(text: string): PiiMatch[];
}

const digits = (s: string): number[] => [...s].filter((c) => c >= '0' && c <= '9').map(Number);
const weighted = (d: number[], w: number[]): number => w.reduce((a, x, i) => a + x * (d[i] ?? 0), 0);

export function isValidPesel(s: string): boolean {
  const d = digits(s);
  if (d.length !== 11) return false;
  const sum = weighted(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]);
  return (10 - (sum % 10)) % 10 === d[10];
}

export function isValidNip(s: string): boolean {
  const d = digits(s);
  if (d.length !== 10) return false;
  const c = weighted(d, [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11;
  return c !== 10 && c === d[9];
}

export function isValidIbanPl(s: string): boolean {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (!/^PL\d{26}$/.test(t)) return false;
  const rearranged = t.slice(4) + '2521' + t.slice(2, 4);
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}

interface Rule {
  kind: PiiKind;
  re: RegExp;
  valid: (m: string) => boolean;
}

// Kolejnosc = priorytet przy nakladaniu sie trafien.
const RULES: Rule[] = [
  { kind: 'iban', re: /\bPL\s?\d{2}(?:\s?\d{4}){6}\b/gi, valid: isValidIbanPl },
  { kind: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, valid: () => true },
  { kind: 'pesel', re: /(?<![\d-])\d{11}(?![\d-])/g, valid: isValidPesel },
  { kind: 'nip', re: /(?<![\d-])(?:\d{10}|\d{3}-\d{3}-\d{2}-\d{2}|\d{3}-\d{2}-\d{2}-\d{3})(?![\d-])/g, valid: isValidNip },
  {
    kind: 'phone',
    re: /(?<![\d-])(?:(?:\+|00)48[ -]?)?[1-9]\d{2}[ -]?\d{3}[ -]?\d{3}(?![\d-])/g,
    valid: () => true,
  },
];

/** Detektor regex dla danych PL z walidacja sum kontrolnych (bez falszywych trafien). */
export class RegexPiiDetector implements PiiDetector {
  detect(text: string): PiiMatch[] {
    const found: PiiMatch[] = [];
    for (const rule of RULES) {
      for (const m of text.matchAll(rule.re)) {
        const start = m.index ?? 0;
        const end = start + m[0].length;
        if (!rule.valid(m[0])) continue;
        if (found.some((f) => start < f.end && end > f.start)) continue;
        found.push({ kind: rule.kind, start, end });
      }
    }
    return found.sort((a, b) => a.start - b.start);
  }
}

/** Zastepuje trafienia znacznikiem `[TYP]`. */
export function maskPii(
  text: string,
  matches: readonly PiiMatch[],
  replacer: (m: PiiMatch) => string = (m) => `[${m.kind.toUpperCase()}]`,
): string {
  let out = '';
  let pos = 0;
  for (const m of [...matches].sort((a, b) => a.start - b.start || b.end - a.end)) {
    // Nakładające się trafienia (np. z zewnętrznego detektora): zastąpiony fragment nie może wrócić do wyjścia.
    if (m.end <= pos) continue;
    if (m.start < pos) {
      out += replacer({ ...m, start: pos });
      pos = m.end;
      continue;
    }
    out += text.slice(pos, m.start) + replacer(m);
    pos = m.end;
  }
  return out + text.slice(pos);
}
