import { createHash } from 'node:crypto';
import { StatementParseError, type StatementEntry } from './types.js';

const ZERO_DEC = new Set(['JPY', 'KRW']);
const THREE_DEC = new Set(['BHD', 'KWD', 'OMR', 'TND', 'JOD']);
export function decimalsFor(ccy: string): number {
  return ZERO_DEC.has(ccy) ? 0 : THREE_DEC.has(ccy) ? 3 : 2;
}

/** "1234,56" lub "1234.56" -> bigint minor. Bez float. */
export function parseAmountMinor(raw: string, ccy: string): bigint {
  const s = raw.trim().replace(',', '.');
  const m = /^(\d+)(?:\.(\d*))?$/.exec(s);
  if (!m) throw new StatementParseError(`niepoprawna kwota: "${raw}"`);
  const d = decimalsFor(ccy);
  const frac = (m[2] ?? '').padEnd(d, '0');
  if (frac.length > d && /[1-9]/.test(frac.slice(d))) throw new StatementParseError(`za duzo miejsc po przecinku: "${raw}"`);
  return BigInt(m[1]! + frac.slice(0, d));
}

export function isoDate(y: string, m: string, d: string): string {
  const mm = Number(m);
  const dd = Number(d);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) throw new StatementParseError(`niepoprawna data ${y}-${m}-${d}`);
  return `${y}-${m}-${d}`;
}

export function makeDedupKey(account: string, e: Omit<StatementEntry, 'dedupKey'>): string {
  const h = createHash('sha256');
  h.update([account, e.bookingDate, e.valueDate, e.amountMinor.toString(), e.currency, e.endToEndId ?? '', e.counterpartyIban ?? '', e.title].join('\u0001'));
  return h.digest('hex').slice(0, 32);
}

/** Dodaje licznik do powtarzajacych sie kluczy (dwie identyczne pozycje tego samego dnia to dwa wpisy). */
export function disambiguate(entries: StatementEntry[]): StatementEntry[] {
  const seen = new Map<string, number>();
  return entries.map((e) => {
    const n = seen.get(e.dedupKey) ?? 0;
    seen.set(e.dedupKey, n + 1);
    return n === 0 ? e : { ...e, dedupKey: `${e.dedupKey}.${n}` };
  });
}

export function normIban(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase();
}
