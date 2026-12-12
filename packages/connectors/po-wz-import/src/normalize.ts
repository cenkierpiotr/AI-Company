import { createHash } from 'node:crypto';
import type { Cell } from './csv.js';

export type DateFormat = 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY';

/** Nieujemna liczba dziesietna jako ciag z kropka; null gdy niepoprawna lub ma za duzo miejsc po przecinku. */
export function parseDecimal(cell: Cell, decimalSep: '.' | ',', maxFraction: number): string | null {
  let t = cell.text.replace(/[\s ]/g, '');
  if (t === '') return null;
  if (cell.numeric) {
    // XLSX przechowuje double: usun artefakty typu 12.500000000000002
    const n = Number(t);
    if (!Number.isFinite(n)) return null;
    t = n.toFixed(6).replace(/\.?0+$/, '');
  } else if (decimalSep === ',') t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  if (!/^\d{1,14}(\.\d+)?$/.test(t)) return null;
  const [i = '', f = ''] = t.split('.');
  const frac = f.replace(/0+$/, '');
  if (frac.length > maxFraction) return null;
  return frac === '' ? i.replace(/^0+(?=\d)/, '') : `${i.replace(/^0+(?=\d)/, '')}.${frac}`;
}

/** "12,50" -> 1250 groszy (bez float). Null gdy poza groszami (>2 miejsca) lub niepoprawne. */
export function parseMinor(cell: Cell, decimalSep: '.' | ','): number | null {
  const d = parseDecimal(cell, decimalSep, 2);
  if (d === null) return null;
  const [i = '0', f = ''] = d.split('.');
  const v = Number(i) * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(v) ? v : null;
}

function validDate(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  if (y < 2000 || y > 2100) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Data jako YYYY-MM-DD; komorki liczbowe XLSX (numer seryjny Excela) sa konwertowane. */
export function parseDate(cell: Cell, fmt: DateFormat): string | null {
  const t = cell.text.trim();
  if (cell.numeric) {
    const serial = Math.floor(Number(t));
    if (!Number.isFinite(serial) || serial < 36526 || serial > 73415) return null;
    const dt = new Date((serial - 25569) * 86400000);
    return validDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  let m: RegExpExecArray | null;
  if (fmt === 'YYYY-MM-DD') {
    m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    return m ? validDate(+m[1]!, +m[2]!, +m[3]!) : null;
  }
  m = (fmt === 'DD.MM.YYYY' ? /^(\d{2})\.(\d{2})\.(\d{4})$/ : /^(\d{2})\/(\d{2})\/(\d{4})$/).exec(t);
  return m ? validDate(+m[3]!, +m[2]!, +m[1]!) : null;
}

/** Suma kontrolna NIP (wagi 6,5,7,2,3,4,5,6,7); zwraca same cyfry lub null. */
export function normalizeNip(raw: string): string | null {
  const digits = raw.replace(/^PL/i, '').replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(digits)) return null;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = w.reduce((a, x, i) => a + x * Number(digits[i]), 0) % 11;
  return sum === 10 || sum !== Number(digits[9]) ? null : digits;
}

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
