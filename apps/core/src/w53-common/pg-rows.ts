import type { Queryable } from '../safety/counter-store.js';

// W53: drobne pomocniki Postgresa dla storow (nazwy tabel i kolumn pochodza wylacznie z kodu, nigdy z wejscia).
const snake = (k: string): string => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (k: string): string => k.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

/** Wiersz SQL na obiekt camelCase; timestamptz (Date) na ISO. */
export function fromRow<T>(r: Record<string, unknown>): T {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) o[camel(k)] = v instanceof Date ? v.toISOString() : v;
  return o as T;
}

/** INSERT ... ON CONFLICT DO NOTHING; undefined gdy konflikt unikalnosci (czyli duplikat). */
export async function insertRow<T>(db: Queryable, table: string, obj: object): Promise<T | undefined> {
  const entries = Object.entries(obj).map(([k, v]) => [snake(k), v === undefined ? null : v] as const);
  const cols = entries.map(([k]) => k).join(', ');
  const ph = entries.map((_e, i) => `$${i + 1}`).join(', ');
  const r = await db.query(`INSERT INTO ${table} (${cols}) VALUES (${ph}) ON CONFLICT DO NOTHING RETURNING *`, entries.map(([, v]) => v));
  const row = r.rows[0];
  return row ? fromRow<T>(row) : undefined;
}

/** UPDATE ... WHERE id AND (kolumna statusu IN from) atomowo; undefined gdy brak wiersza lub zly status. */
export async function updateRow<T>(db: Queryable, table: string, id: string, patch: object, from?: { column: string; values: readonly string[] }): Promise<T | undefined> {
  const entries = Object.entries(patch).map(([k, v]) => [snake(k), v === undefined ? null : v] as const);
  if (entries.length === 0) return undefined;
  const sets = entries.map(([k], i) => `${k} = $${i + 2}`).join(', ');
  const params: unknown[] = [id, ...entries.map(([, v]) => v)];
  let where = 'id = $1';
  if (from) {
    params.push([...from.values]);
    where += ` AND ${snake(from.column)} = ANY($${params.length})`;
  }
  const r = await db.query(`UPDATE ${table} SET ${sets} WHERE ${where} RETURNING *`, params);
  const row = r.rows[0];
  return row ? fromRow<T>(row) : undefined;
}

export async function selectOne<T>(db: Queryable, sql: string, params: unknown[]): Promise<T | undefined> {
  const row = (await db.query(sql, params)).rows[0];
  return row ? fromRow<T>(row) : undefined;
}

export async function selectAll<T>(db: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows.map((r) => fromRow<T>(r));
}
