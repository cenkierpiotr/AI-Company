import { randomUUID } from 'node:crypto';
import { createError, toHttp, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';

// W51: wspolne klocki modulow systemow zarzadzania (isms, qms, itsm, bhp-esg, policies, insurance).
// Repo<T> ma dwie implementacje (pamiec i Postgres), wiec kazdy modul ma jedna logike domenowa i cienkie store'y.

export type MgmtErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class MgmtError extends Error {
  constructor(
    readonly code: MgmtErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MgmtError';
  }
}

export interface MgmtActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DAY_MS = 86_400_000;

export const isValidDate = (s: string): boolean => {
  if (!DATE_RE.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
};
export const addDays = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export function oneOf<T extends string>(list: readonly T[], v: unknown, what: string): T {
  if (typeof v !== 'string' || !list.includes(v as T)) throw new MgmtError('INVALID', `${what}: niedozwolona wartosc.`);
  return v as T;
}

export function textField(v: unknown, what: string, max = 200): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length < 1 || t.length > max) throw new MgmtError('INVALID', `${what}: 1-${max} znakow.`);
  return t;
}

export function uuidField(v: unknown, what: string): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new MgmtError('INVALID', `${what}: wymagany identyfikator uuid.`);
  return v;
}

export function dateField(v: unknown, what: string): string {
  if (typeof v !== 'string' || !isValidDate(v)) throw new MgmtError('INVALID', `${what}: wymagana data RRRR-MM-DD.`);
  return v;
}

export function intField(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new MgmtError('INVALID', `${what}: liczba calkowita ${min}-${max}.`);
  return v;
}

export interface BaseDeps {
  clock: Clock;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

export abstract class ServiceBase {
  protected readonly id: () => string;
  constructor(protected readonly base: BaseDeps) {
    this.id = base.newId ?? randomUUID;
  }
  protected nowIso(): string {
    return this.base.clock.now().toISOString();
  }
  protected today(): string {
    return this.nowIso().slice(0, 10);
  }
  protected async audit(actor: MgmtActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.base.audit.append({ actor, action, meta });
  }
  protected requireHuman(actor: MgmtActor, what: string): void {
    if (actor.kind !== 'human') throw new MgmtError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  /** Szkic do zatwierdzenia czlowieka: pozycja w inboxie bez danych osobowych w tresci. */
  protected async propose(actor: MgmtActor, fallbackAgentId: string, type: string, payload: Record<string, unknown>): Promise<string> {
    const intentId = this.id();
    await this.base.inbox.enqueue({ intentId, agentId: actor.kind === 'agent' ? actor.id : fallbackAgentId, type, requiresContentPreview: true, payload, taint: 'internal' });
    return intentId;
  }
}

// ---- Repo<T> ----

export interface Repo<T extends { id: string }> {
  /** Idempotentnie po polach unikalnych `unique`: zwraca istniejacy wiersz zamiast duplikatu. */
  insert(row: T, unique?: readonly (keyof T)[]): Promise<{ row: T; created: boolean }>;
  get(id: string): Promise<T | undefined>;
  /** Aktualizacja warunkowa: gdy podano `expect`, wiersz musi miec te wartosci (ochrona przed wyscigiem). */
  update(id: string, patch: Partial<T>, expect?: Partial<T>): Promise<T | undefined>;
  list(filter?: Partial<T>): Promise<T[]>;
}

export class MemRepo<T extends { id: string }> implements Repo<T> {
  readonly rows = new Map<string, T>();
  async insert(row: T, unique: readonly (keyof T)[] = []): Promise<{ row: T; created: boolean }> {
    if (unique.length > 0 && unique.every((k) => row[k] !== null && row[k] !== undefined)) {
      const dup = [...this.rows.values()].find((x) => unique.every((k) => x[k] === row[k]));
      if (dup) return { row: { ...dup }, created: false };
    }
    const same = this.rows.get(row.id);
    if (same) return { row: { ...same }, created: false };
    this.rows.set(row.id, { ...row });
    return { row: { ...row }, created: true };
  }
  async get(id: string): Promise<T | undefined> {
    const r = this.rows.get(id);
    return r ? { ...r } : undefined;
  }
  async update(id: string, patch: Partial<T>, expect?: Partial<T>): Promise<T | undefined> {
    const cur = this.rows.get(id);
    if (!cur) return undefined;
    if (expect && !(Object.keys(expect) as (keyof T)[]).every((k) => cur[k] === expect[k])) return undefined;
    const next = { ...cur, ...patch };
    this.rows.set(id, next);
    return { ...next };
  }
  async list(filter: Partial<T> = {}): Promise<T[]> {
    const keys = Object.keys(filter) as (keyof T)[];
    return [...this.rows.values()].filter((r) => keys.every((k) => r[k] === filter[k])).map((r) => ({ ...r }));
  }
}

const snake = (k: string): string => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const camel = (k: string): string => k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());
const IDENT = /^[a-z][a-z0-9_]*$/;

export class PgRepo<T extends { id: string }> implements Repo<T> {
  constructor(
    private readonly db: Queryable,
    private readonly table: string,
    /** Nazwy pol (camelCase) typu date: zwracane jako RRRR-MM-DD. */
    private readonly dateFields: readonly string[] = [],
  ) {
    if (!IDENT.test(table)) throw new Error('nieprawidlowa nazwa tabeli');
  }
  private col(k: string): string {
    const c = snake(k);
    if (!IDENT.test(c)) throw new Error('nieprawidlowa nazwa kolumny');
    return c;
  }
  private map(r: Record<string, unknown>): T {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      const key = camel(k);
      out[key] = v instanceof Date ? (this.dateFields.includes(key) ? v.toISOString().slice(0, 10) : v.toISOString()) : v;
    }
    return out as T;
  }
  async insert(row: T, unique: readonly (keyof T)[] = []): Promise<{ row: T; created: boolean }> {
    const rec = row as Record<string, unknown>;
    const keys = Object.keys(rec);
    const sql = `INSERT INTO ${this.table} (${keys.map((k) => this.col(k)).join(', ')}) VALUES (${keys.map((_k, i) => `$${i + 1}`).join(', ')}) ON CONFLICT DO NOTHING RETURNING *`;
    const ins = (await this.db.query(sql, keys.map((k) => rec[k] ?? null))).rows[0];
    if (ins) return { row: this.map(ins), created: true };
    const probe: (keyof T)[] = unique.length > 0 && unique.every((k) => row[k] !== null && row[k] !== undefined) ? [...unique] : ['id'];
    const ex = (await this.db.query(`SELECT * FROM ${this.table} WHERE ${probe.map((k, i) => `${this.col(String(k))} = $${i + 1}`).join(' AND ')}`, probe.map((k) => row[k]))).rows[0];
    if (!ex) throw new MgmtError('CONFLICT', 'Naruszenie ograniczenia unikalnosci.');
    return { row: this.map(ex), created: false };
  }
  async get(id: string): Promise<T | undefined> {
    const r = (await this.db.query(`SELECT * FROM ${this.table} WHERE id = $1`, [id])).rows[0];
    return r ? this.map(r) : undefined;
  }
  async update(id: string, patch: Partial<T>, expect: Partial<T> = {}): Promise<T | undefined> {
    const p = patch as Record<string, unknown>;
    const pk = Object.keys(p);
    if (pk.length === 0) return this.get(id);
    const params: unknown[] = [id];
    const sets = pk.map((k) => {
      params.push(p[k] ?? null);
      return `${this.col(k)} = $${params.length}`;
    });
    const e = expect as Record<string, unknown>;
    const conds = Object.keys(e).map((k) => {
      const v = e[k];
      if (v === null || v === undefined) return `${this.col(k)} IS NULL`;
      params.push(v);
      return `${this.col(k)} = $${params.length}`;
    });
    const r = (await this.db.query(`UPDATE ${this.table} SET ${sets.join(', ')} WHERE id = $1${conds.map((c) => ` AND ${c}`).join('')} RETURNING *`, params)).rows[0];
    return r ? this.map(r) : undefined;
  }
  async list(filter: Partial<T> = {}): Promise<T[]> {
    const f = filter as Record<string, unknown>;
    const params: unknown[] = [];
    const conds = Object.keys(f).map((k) => {
      const v = f[k];
      if (v === null || v === undefined) return `${this.col(k)} IS NULL`;
      params.push(v);
      return `${this.col(k)} = $${params.length}`;
    });
    const where = conds.length > 0 ? ` WHERE ${conds.join(' AND ')}` : '';
    return (await this.db.query(`SELECT * FROM ${this.table}${where} ORDER BY created_at, id`, params)).rows.map((r) => this.map(r));
  }
}

// ---- trasy ----

export interface MgmtIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface RouteDeps<S> {
  /** undefined = modul wylaczony (flaga env). */
  service?: S;
  authenticate(req: FastifyRequest): Promise<MgmtIdentity | undefined>;
}

export interface RouteCtx<S> {
  who: MgmtIdentity;
  actor: MgmtActor;
  body: unknown;
  query: Record<string, unknown>;
  params: Record<string, string>;
  svc: S;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

export const bodyField = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];

/** Rejestruje POST (tylko admin/approver) i GET (admin/approver/compliance); modul wylaczony = 409 <KOD>_DISABLED. */
export function routeKit<S>(app: FastifyInstance, prefix: string, disabledCode: string, deps: RouteDeps<S>) {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<MgmtIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const allowed = write ? who.role === 'admin' || who.role === 'approver' : who.role !== 'viewer';
    if (!allowed) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof MgmtError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  const handle = (write: boolean, handler: (c: RouteCtx<S>) => Promise<unknown>) => async (req: FastifyRequest, reply: FastifyReply) => {
    const who = await guard(req, reply, write);
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: disabledCode });
    const svc = deps.service;
    return run(reply, () => handler({ who, actor: { kind: 'human', id: who.id }, body: req.body, query: (req.query ?? {}) as Record<string, unknown>, params: (req.params ?? {}) as Record<string, string>, svc }));
  };
  return {
    post: (path: string, handler: (c: RouteCtx<S>) => Promise<unknown>): void => {
      app.post(`${prefix}/${path}`, handle(true, handler));
    },
    get: (path: string, handler: (c: RouteCtx<S>) => Promise<unknown>): void => {
      app.get(`${prefix}/${path}`, handle(false, handler));
    },
  };
}
