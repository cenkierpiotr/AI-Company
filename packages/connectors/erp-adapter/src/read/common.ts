import { ErpAdapterError, MAX_PAGES, isoDay, toMinor } from '../http.js';
import { withRetry, type RetryDeps } from '../pipeline/retry.js';
import { systemClock } from '../pipeline/clock.js';
import type { ErpBalance, ErpPage } from './types.js';

export type Skipped = { kind: 'contractor' | 'product' | 'balance'; externalId?: string; message: string };

/** Powtorzenia 429/5xx/siec z backoffem (jitter); GET jest idempotentny. FetchLike nie zwraca naglowkow, wiec Retry-After nie jest czytany (patrz docs). */
export async function readRetry<T>(fn: () => Promise<T>, deps?: RetryDeps): Promise<T> {
  const d: RetryDeps = deps ?? { clock: systemClock, random: Math.random, policy: { maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 8000 } };
  return (await withRetry(fn, d)).value;
}

export function skip(list: Skipped[], kind: Skipped['kind'], externalId: string, err: unknown): void {
  const raw = err instanceof Error ? err.message : 'nieznany blad';
  list.push({ kind, ...(externalId ? { externalId } : {}), message: raw.slice(0, 300) });
}

/** Strona z batcha: pelna strona (== size) oznacza, ze moze byc kolejna; paginacja konczy sie na pustej lub niepelnej. */
export function toPage<T>(items: T[], rawCount: number, page: number, size: number): ErpPage<T> {
  return { items, nextPage: rawCount >= size && page < MAX_PAGES ? page + 1 : null };
}

export function assertPage(page: number): void {
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGES) throw new ErpAdapterError('niepoprawny numer strony');
}

/** Kwota z zakresu groszy (nieujemna) lub 0; ujemne pozostale do zaplaty (nadplata) traktowane jako 0. */
export function remainingMinor(gross: unknown, paid: unknown): number {
  const g = toMinor(gross);
  const p = toMinor(String(paid ?? '0').trim() === '' ? '0' : paid);
  return Math.max(0, g - p);
}

interface Row { key: string; name: string; nipHash: string | null; currency: string; remaining: number; due: string | null }

/** Agreguje wiersze faktur w salda per kontrahent i waluta. Przeterminowane: termin < asOf. */
export function aggregateBalances(rows: Row[], asOf: string): ErpBalance[] {
  const day = isoDay(asOf);
  const map = new Map<string, ErpBalance>();
  for (const r of rows) {
    if (r.remaining <= 0) continue;
    const k = `${r.key}|${r.currency}`;
    const cur = map.get(k) ?? { contractorKey: r.key, contractorName: r.name, nipHash: r.nipHash, currency: r.currency, openMinor: 0, overdueMinor: 0, openDocuments: 0, asOf: day, taint: 'untrusted' as const };
    cur.openMinor += r.remaining;
    cur.openDocuments += 1;
    if (r.due && r.due < day) cur.overdueMinor += r.remaining;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => a.contractorKey.localeCompare(b.contractorKey));
}
export type { Row as BalanceRow };
