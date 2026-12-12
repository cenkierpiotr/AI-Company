import type { Clock } from '@acos/contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AuditPool } from '../audit/pool.js';

export interface Session {
  id: string;
  accountId: string;
  csrfToken: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number; // limit bezwzględny (ms)
}

// Magazyn widzi wyłącznie sha256 tokenu; surowy token nigdy nie opuszcza SessionService i cookie.
export interface SessionStore {
  insert(tokenHash: Buffer, s: Session): Promise<void>;
  get(tokenHash: Buffer): Promise<(Session & { revoked: boolean }) | undefined>;
  touch(tokenHash: Buffer, lastSeenAt: number): Promise<void>;
  revoke(tokenHash: Buffer): Promise<void>;
  revokeAll(accountId: string): Promise<void>;
}

export const IDLE_TTL_MS = 60 * 60_000;
export const ABSOLUTE_TTL_MS = 8 * 60 * 60_000;

const sha = (token: string): Buffer => createHash('sha256').update(token).digest();
const opaque = (): string => randomBytes(32).toString('base64url');
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export class InMemorySessionStore implements SessionStore {
  private readonly rows = new Map<string, Session & { revoked: boolean }>();
  all(): IterableIterator<Session & { tokenHash: string; revoked: boolean }> {
    return [...this.rows.entries()].map(([tokenHash, s]) => ({ ...s, tokenHash }))[Symbol.iterator]();
  }
  async insert(h: Buffer, s: Session): Promise<void> {
    this.rows.set(h.toString('hex'), { ...s, revoked: false });
  }
  async get(h: Buffer): Promise<(Session & { revoked: boolean }) | undefined> {
    const r = this.rows.get(h.toString('hex'));
    return r ? { ...r } : undefined;
  }
  async touch(h: Buffer, lastSeenAt: number): Promise<void> {
    const r = this.rows.get(h.toString('hex'));
    if (r) r.lastSeenAt = lastSeenAt;
  }
  async revoke(h: Buffer): Promise<void> {
    const r = this.rows.get(h.toString('hex'));
    if (r) r.revoked = true;
  }
  async revokeAll(accountId: string): Promise<void> {
    for (const r of this.rows.values()) if (r.accountId === accountId) r.revoked = true;
  }
}

export class PgSessionStore implements SessionStore {
  constructor(private readonly pool: AuditPool) {}
  async insert(h: Buffer, s: Session): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_sessions (id, token_hash, account_id, csrf_token, created_at, last_seen_at, expires_at)
       VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0), to_timestamp($6 / 1000.0), to_timestamp($7 / 1000.0))`,
      [s.id, h, s.accountId, s.csrfToken, s.createdAt, s.lastSeenAt, s.expiresAt],
    );
  }
  async get(h: Buffer): Promise<(Session & { revoked: boolean }) | undefined> {
    const r = await this.pool.query(
      `SELECT id, account_id, csrf_token,
              (extract(epoch FROM created_at) * 1000)::float8 AS created_at,
              (extract(epoch FROM last_seen_at) * 1000)::float8 AS last_seen_at,
              (extract(epoch FROM expires_at) * 1000)::float8 AS expires_at,
              revoked_at IS NOT NULL AS revoked
         FROM user_sessions WHERE token_hash = $1`,
      [h],
    );
    const row = r.rows[0] as
      | { id: string; account_id: string; csrf_token: string; created_at: number; last_seen_at: number; expires_at: number; revoked: boolean }
      | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      accountId: row.account_id,
      csrfToken: row.csrf_token,
      createdAt: Number(row.created_at),
      lastSeenAt: Number(row.last_seen_at),
      expiresAt: Number(row.expires_at),
      revoked: row.revoked,
    };
  }
  async touch(h: Buffer, lastSeenAt: number): Promise<void> {
    await this.pool.query('UPDATE user_sessions SET last_seen_at = to_timestamp($2 / 1000.0) WHERE token_hash = $1', [h, lastSeenAt]);
  }
  async revoke(h: Buffer): Promise<void> {
    await this.pool.query('UPDATE user_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [h]);
  }
  async revokeAll(accountId: string): Promise<void> {
    await this.pool.query('UPDATE user_sessions SET revoked_at = now() WHERE account_id = $1 AND revoked_at IS NULL', [accountId]);
  }
}

export interface SessionServiceDeps {
  store: SessionStore;
  clock: Clock;
  idleTtlMs?: number;
  absoluteTtlMs?: number;
}

export class SessionService {
  private readonly idle: number;
  private readonly absolute: number;
  constructor(private readonly deps: SessionServiceDeps) {
    this.idle = deps.idleTtlMs ?? IDLE_TTL_MS;
    this.absolute = deps.absoluteTtlMs ?? ABSOLUTE_TTL_MS;
  }

  async create(accountId: string): Promise<{ token: string; session: Session }> {
    const now = this.deps.clock.nowMs();
    const token = opaque();
    const session: Session = {
      id: randomUUID(),
      accountId,
      csrfToken: opaque(),
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + this.absolute,
    };
    await this.deps.store.insert(sha(token), session);
    return { token, session };
  }

  // Zwraca aktywną sesję i przesuwa limit bezczynności; undefined dla nieznanej/wygasłej/unieważnionej.
  async resolve(token: string): Promise<Session | undefined> {
    if (!TOKEN_RE.test(token)) return undefined;
    const h = sha(token);
    const s = await this.deps.store.get(h);
    if (!s || s.revoked) return undefined;
    const now = this.deps.clock.nowMs();
    if (now >= s.expiresAt || now - s.lastSeenAt > this.idle) return undefined;
    await this.deps.store.touch(h, now);
    return { ...s, lastSeenAt: now };
  }

  async revoke(token: string): Promise<void> {
    if (TOKEN_RE.test(token)) await this.deps.store.revoke(sha(token));
  }

  async revokeAll(accountId: string): Promise<void> {
    await this.deps.store.revokeAll(accountId);
  }
}
