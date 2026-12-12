import { PlRecognizers, mergeMatches } from './pii-presidio.js';
import { isValidIbanPl, isValidNip, isValidPesel, maskPii, type PiiDetector, type PiiMatch } from './pii.js';

/** Suma kontrolna Luhna (numery kart platniczych). */
export function isValidLuhn(s: string): boolean {
  const d = [...s].filter((c) => c >= '0' && c <= '9').map(Number);
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let x = d[d.length - 1 - i]!;
    if (i % 2 === 1) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    sum += x;
  }
  return sum % 10 === 0;
}

/** Numer karty: 13-19 cyfr z Luhnem, pierwsza cyfra 2-6 (Visa, MC, Amex, Discover, Maestro). */
export function isValidCardNumber(s: string): boolean {
  const d = s.replace(/\D/g, '');
  return /^[2-6]/.test(d) && !/^(\d)\1+$/.test(d) && isValidLuhn(d);
}

/** IBAN dowolnego kraju (ISO 13616, mod 97); litery zamieniane na 10..35. */
export function isValidIban(s: string): boolean {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(t)) return false;
  let rem = 0;
  for (const ch of t.slice(4) + t.slice(0, 4)) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) rem = (rem * 10 + Number(c)) % 97;
  }
  return rem === 1;
}

const ZERO_WIDTH = /[​-‏⁠⁦-⁩﻿­]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

/**
 * Normalizacja przed detekcja: NFKC (cyfry pelnej szerokosci, znaki zgodnosciowe), usuniecie znakow
 * zerowej szerokosci i kontrolnych. Maskowanie dziala na tekscie znormalizowanym,
 * wiec obfuskacja Unicode nie omija detektora.
 */
export function normalizeForPii(text: string): string {
  return text.normalize('NFKC').replace(ZERO_WIDTH, '').replace(CONTROL, ' ');
}

const SEP = '[ .\\-_/\\u00A0]';
const DIGIT_RUN = new RegExp(`(?<![\\dA-Za-z])\\d(?:${SEP}?\\d){8,25}(?![\\d])`, 'g');
const IBAN_ANY = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?(?![A-Za-z0-9])/gi;
const EMAIL_OBF = /[A-Za-z0-9._%+-]+\s*(?:\[at\]|\(at\)|\{at\}|<at>)\s*[A-Za-z0-9-]+(?:\s*(?:\[dot\]|\(dot\)|\{dot\}|\.)\s*[A-Za-z0-9-]+)+/gi;
const LABELED =
  /(?:pesel|nip|regon|iban|rachunek|konto|numer\s+konta|nr\s+konta|dow[oó]d|nr\s+dow\w*|paszport|passport|karta|card|cvv|cvc)\b[^\n\dA-Za-z]{0,12}([A-Za-z]{0,3}\d(?:[ .\-_/]?\d){5,34})/gi;

function digitRunKind(raw: string): PiiMatch['kind'] | undefined {
  const d = raw.replace(/\D/g, '');
  if (d.length === 11 && isValidPesel(d)) return 'pesel';
  if (d.length === 10 && isValidNip(d)) return 'nip';
  if (d.length >= 13 && d.length <= 19 && isValidCardNumber(d)) return 'card';
  if (d.length === 26 && isValidIbanPl(`PL${d}`)) return 'iban';
  return undefined;
}

/**
 * Odporny detektor PII: reguly PL (PESEL, NIP, REGON, dowod, adres, IBAN PL, e-mail, telefon) plus
 * karty (Luhn), IBAN dowolnego kraju, numery z separatorami, e-mail zapisany [at]/[dot]
 * i identyfikatory poprzedzone etykieta (bez wymogu poprawnej sumy kontrolnej: lepiej zamaskowac niz wyslac).
 */
export class HardenedPiiDetector implements PiiDetector {
  private readonly base = new PlRecognizers();

  detect(text: string): PiiMatch[] {
    const found: PiiMatch[] = [...this.base.detect(text)];
    for (const m of text.matchAll(DIGIT_RUN)) {
      const kind = digitRunKind(m[0]);
      if (kind) found.push({ kind, start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
    }
    for (const m of text.matchAll(IBAN_ANY)) {
      if (isValidIban(m[0])) found.push({ kind: 'iban', start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
    }
    for (const m of text.matchAll(EMAIL_OBF)) found.push({ kind: 'email', start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
    for (const m of text.matchAll(LABELED)) {
      const v = m[1] ?? '';
      if (v.replace(/\D/g, '').length < 6) continue;
      const start = (m.index ?? 0) + m[0].length - v.length;
      const label = m[0].slice(0, m[0].length - v.length);
      const kind: PiiMatch['kind'] = /karta|card|cvv|cvc/i.test(label)
        ? 'card'
        : /iban|konto|rachunek/i.test(label)
          ? 'iban'
          : /pesel/i.test(label)
            ? 'pesel'
            : /nip/i.test(label)
              ? 'nip'
              : /regon/i.test(label)
                ? 'regon'
                : 'id_card';
      found.push({ kind, start, end: start + v.length });
    }
    return mergeMatches(found);
  }
}

const detector = new HardenedPiiDetector();

/** Normalizuje i maskuje PII; zwraca tekst do wyslania na zewnatrz oraz liczbe zamaskowanych fragmentow. */
export function sanitizePii(text: string): { text: string; masked: number } {
  const n = normalizeForPii(text);
  const m = detector.detect(n);
  return { text: maskPii(n, m), masked: m.length };
}

/**
 * Fail-closed: po zamaskowaniu tekst nie moze juz zawierac wykrywalnych danych. Zwraca rodzaje pozostalych
 * trafien (puste = czysto). Wolajacy przy dostawcy zewnetrznym przerywa zadanie, gdy lista jest niepusta.
 */
export function findResidualPii(maskedText: string): PiiMatch['kind'][] {
  return [...new Set(detector.detect(normalizeForPii(maskedText)).map((m) => m.kind))];
}
