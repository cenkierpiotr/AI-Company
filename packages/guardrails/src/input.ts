import { classifyTaintSource, createError } from '@acos/contracts';
import type { ActionableError, TaintLevel } from '@acos/contracts';

/** Domyslny limit rozmiaru wejscia (bajty UTF-8). */
export const DEFAULT_MAX_INPUT_BYTES = 262_144;

// Znaki niewidoczne: zerowej szerokosci, kierunkowe (bidi), BOM, soft hyphen, tagi Unicode.
const INVISIBLE =
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}]/gu;
// Znaki sterujace poza \n i \t.
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

// Lookalike'i cyrylicy i greki -> lacinica (tylko najczestsze, uzywane w atakach).
const CONFUSABLES: Record<string, string> = {
  'а': 'a', 'в': 'B', 'с': 'c', 'е': 'e', 'н': 'H', 'к': 'K', 'м': 'M', 'о': 'o', 'р': 'p', 'т': 'T',
  'х': 'x', 'у': 'y', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd', 'ɡ': 'g',
  'А': 'A', 'В': 'B', 'С': 'C', 'Е': 'E', 'Н': 'H', 'К': 'K', 'М': 'M', 'О': 'O', 'Р': 'P', 'Т': 'T',
  'Х': 'X', 'У': 'Y', 'І': 'I', 'Ј': 'J', 'Ѕ': 'S',
  'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O',
  'Ρ': 'P', 'Τ': 'T', 'Υ': 'Y', 'Χ': 'X', 'ο': 'o', 'ν': 'v', 'ι': 'i', 'α': 'a',
};
const CONFUSABLE_RE = new RegExp(`[${Object.keys(CONFUSABLES).join('')}]`, 'g');

/** Zamienia homoglify tylko w slowach mieszanych (zawierajacych lacinice), zeby nie psuc czystego cyrylicznego tekstu. */
function foldHomoglyphs(text: string): string {
  return text.replace(/\S+/g, (word) =>
    /[A-Za-z]/.test(word) ? word.replace(CONFUSABLE_RE, (c) => CONFUSABLES[c] ?? c) : word,
  );
}

/** NFKC, usuniecie znakow niewidocznych i sterujacych, zamiana homoglifow. */
export function normalizeText(text: string): string {
  const nfkc = text.normalize('NFKC');
  const clean = nfkc.replace(INVISIBLE, '').replace(CONTROL, '');
  return foldHomoglyphs(clean);
}

export interface GuardInputOptions {
  /** Zrodlo wejscia, np. `email:a@b.pl`, `human:u1`, `agent:x`. */
  source: string;
  correlation_id: string;
  maxBytes?: number;
}

export type GuardInputResult =
  | { ok: true; text: string; taint: TaintLevel; modified: boolean }
  | { ok: false; error: ActionableError };

/** Guardrail wejscia: limit rozmiaru, normalizacja i taint ze zrodla. */
export function guardInput(text: string, opts: GuardInputOptions): GuardInputResult {
  const max = opts.maxBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const size = Buffer.byteLength(text, 'utf8');
  if (size > max) {
    return {
      ok: false,
      error: createError({
        code: 'GUARDRAIL_BLOCKED',
        message: `Wejście przekracza limit rozmiaru (${size} > ${max} bajtów).`,
        correlation_id: opts.correlation_id,
      }),
    };
  }
  const normalized = normalizeText(text);
  // NFKC potrafi wielokrotnie powiększyć tekst, więc limit sprawdzamy także po normalizacji.
  const normSize = Buffer.byteLength(normalized, 'utf8');
  if (normSize > max) {
    return {
      ok: false,
      error: createError({
        code: 'GUARDRAIL_BLOCKED',
        message: `Wejście po normalizacji przekracza limit rozmiaru (${normSize} > ${max} bajtów).`,
        correlation_id: opts.correlation_id,
      }),
    };
  }
  return {
    ok: true,
    text: normalized,
    taint: classifyTaintSource(opts.source),
    modified: normalized !== text,
  };
}
