import type { Queryable } from '../safety/counter-store.js';
// W49: wspolna, mala warstwa tabel dla modulow PMO/agile/service-billing/change-mgmt/lean-sixsigma.
// Konwencja kolumn: camelCase w kodzie, snake_case w SQL; kolumny *_at to timestamptz (ISO), *_on to date (YYYY-MM-DD).

export interface Table<T extends { id: string }> {
  /** Idempotentnie po kluczu unikalnym: duplikat zwraca istniejacy wiersz (created=false). */
  insert(row: T): Promise<{ row: T; created: boolean }>;
  get(id: string): Promise<T | undefined>;
  update(id: string, patch: Partial<T>): Promise<T | undefined>;
  /** Rownosc po podanych polach, w kolejnosci wstawienia. */
  list(where?: Partial<T>): Promise<T[]>;
  remove(where: Partial<T>): Promise<number>;
}

const snake = (s: string): string => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (s: string): string => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());

export function fromRow<T>(r: Record<string, unknown>): T {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    const key = camel(k);
    o[key] = v instanceof Date ? (key.endsWith('On') ? v.toISOString().slice(0, 10) : v.toISOString()) : v;
  }
  return o as T;
}

const matches = <T>(row: T, where: Partial<T>): boolean => (Object.entries(where) as [keyof T, unknown][]).every(([k, v]) => v === undefined || (row[k] ?? null) === (v ?? null));

export class InMemoryTable<T extends { id: string }> implements Table<T> {
  readonly rows = new Map<string, T>();
  constructor(private readonly unique: (keyof T)[] = []) {}

  async insert(row: T): Promise<{ row: T; created: boolean }> {
    if (this.unique.length > 0) {
      const dup = [...this.rows.values()].find((x) => this.unique.every((k) => x[k] === row[k]));
      if (dup) return { row: dup, created: false };
    }
    this.rows.set(row.id, row);
    return { row, created: true };
  }
  async get(id: string): Promise<T | undefined> {
    return this.rows.get(id);
  }
  async update(id: string, patch: Partial<T>): Promise<T | undefined> {
    const cur = this.rows.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as T;
    this.rows.set(id, next);
    return next;
  }
  async list(where: Partial<T> = {}): Promise<T[]> {
    return [...this.rows.values()].filter((r) => matches(r, where));
  }
  async remove(where: Partial<T>): Promise<number> {
    let n = 0;
    for (const r of [...this.rows.values()]) {
      if (matches(r, where)) {
        this.rows.delete(r.id);
        n += 1;
      }
    }
    return n;
  }
}

export class PgTable<T extends { id: string }> implements Table<T> {
  constructor(
    private readonly db: Queryable,
    private readonly table: string,
    private readonly unique: (keyof T & string)[] = [],
  ) {}

  private where(w: Partial<T>): { sql: string; params: unknown[] } {
    const parts: string[] = [];
    const params: unknown[] = [];
    for (const [k, v] of Object.entries(w)) {
      if (v === undefined) continue;
      if (v === null) parts.push(`${snake(k)} IS NULL`);
      else {
        params.push(v);
        parts.push(`${snake(k)} = $${params.length}`);
      }
    }
    return { sql: parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : '', params };
  }

  async insert(row: T): Promise<{ row: T; created: boolean }> {
    const entries = Object.entries(row).filter(([, v]) => v !== undefined);
    const cols = entries.map(([k]) => snake(k)).join(', ');
    const ph = entries.map((_e, i) => `$${i + 1}`).join(', ');
    const ins = await this.db.query(`INSERT INTO ${this.table} (${cols}) VALUES (${ph}) ON CONFLICT DO NOTHING RETURNING *`, entries.map(([, v]) => v));
    const created = ins.rows[0];
    if (created) return { row: fromRow<T>(created), created: true };
    const w: Partial<T> = {};
    for (const k of this.unique) w[k] = row[k];
    const ex = (await this.list(w))[0];
    return { row: ex ?? row, created: false };
  }
  async get(id: string): Promise<T | undefined> {
    const r = (await this.db.query(`SELECT * FROM ${this.table} WHERE id = $1`, [id])).rows[0];
    return r ? fromRow<T>(r) : undefined;
  }
  async update(id: string, patch: Partial<T>): Promise<T | undefined> {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return this.get(id);
    const set = entries.map(([k], i) => `${snake(k)} = $${i + 2}`).join(', ');
    const r = (await this.db.query(`UPDATE ${this.table} SET ${set} WHERE id = $1 RETURNING *`, [id, ...entries.map(([, v]) => v)])).rows[0];
    return r ? fromRow<T>(r) : undefined;
  }
  async list(where: Partial<T> = {}): Promise<T[]> {
    const w = this.where(where);
    return (await this.db.query(`SELECT * FROM ${this.table}${w.sql} ORDER BY created_at, id`, w.params)).rows.map((r) => fromRow<T>(r));
  }
  async remove(where: Partial<T>): Promise<number> {
    const w = this.where(where);
    if (w.sql === '') return 0;
    return (await this.db.query(`DELETE FROM ${this.table}${w.sql} RETURNING id`, w.params)).rows.length;
  }
}

/** Wspolny typ wykonawcy akcji. */
export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

/** Referencja do projektu (modul projects buduje inny agent): tylko identyfikator i tytul. */
export interface ProjectRef {
  id: string;
  title: string;
}
/** Port katalogu projektow; adapter docelowy dostarczy integrator, tu fake. */
export interface ProjectDirectory {
  get(id: string): Promise<ProjectRef | undefined>;
}
export class FakeProjectDirectory implements ProjectDirectory {
  readonly projects = new Map<string, ProjectRef>();
  add(p: ProjectRef): void {
    this.projects.set(p.id, p);
  }
  async get(id: string): Promise<ProjectRef | undefined> {
    return this.projects.get(id);
  }
}

export const isDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
};
