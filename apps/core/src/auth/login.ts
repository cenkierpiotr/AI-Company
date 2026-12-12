import {
  LoginRequestSchema,
  createError,
  toHttp,
  type ActionableError,
  type AuditSink,
  type Clock,
  type SessionInfo,
} from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AccountStore } from './accounts.js';
import { csrfEqual, resolveSessionContext } from './authenticate.js';
import { clearCookie, sessionCookie } from './cookies.js';
import { DEFAULT_ARGON, hashPassword, needsRehash, verifyPassword, type ArgonParams } from './password.js';
import { ABSOLUTE_TTL_MS, IDLE_TTL_MS, type Session, type SessionService } from './sessions.js';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;
// Limit per IP szerszy niż per login (NAT, wiele kont za jednym adresem).
export const LOGIN_IP_MAX_FAILURES = 20;
const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';
const MAX_TRACKED = 10_000;

export interface AuthRoutesDeps {
  accounts: AccountStore;
  sessions: SessionService;
  audit: AuditSink;
  clock: Clock;
  secureCookies: boolean;
  argon?: ArgonParams;
}

// Okno przesuwne błędnych logowań per login (w pamięci procesu: wystarcza dla pojedynczej instancji core).
class LoginThrottle {
  private readonly fails = new Map<string, number[]>();
  constructor(
    private readonly clock: Clock,
    private readonly max: number = LOGIN_MAX_FAILURES,
  ) {}
  private recent(key: string): number[] {
    const cutoff = this.clock.nowMs() - LOGIN_WINDOW_MS;
    const list = (this.fails.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length > 0) this.fails.set(key, list);
    else this.fails.delete(key);
    return list;
  }
  retryAfterMs(key: string): number {
    const list = this.recent(key);
    if (list.length < this.max) return 0;
    return (list[0] as number) + LOGIN_WINDOW_MS - this.clock.nowMs();
  }
  fail(key: string): void {
    if (this.fails.size >= MAX_TRACKED) this.fails.delete(this.fails.keys().next().value as string);
    this.fails.set(key, [...this.recent(key), this.clock.nowMs()]);
  }
  reset(key: string): void {
    this.fails.delete(key);
  }
}

export function sessionInfo(s: Session, a: { id: string; personId: string; login: string; role: SessionInfo['role'] }): SessionInfo {
  const expires = Math.min(s.expiresAt, s.lastSeenAt + IDLE_TTL_MS);
  return {
    account_id: a.id,
    person_id: a.personId,
    login: a.login,
    role: a.role,
    csrf_token: s.csrfToken,
    expires_at: new Date(expires).toISOString(),
  };
}

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const argon = deps.argon ?? DEFAULT_ARGON;
  const throttle = new LoginThrottle(deps.clock);
  const ipThrottle = new LoginThrottle(deps.clock, LOGIN_IP_MAX_FAILURES);
  let dummyHash: Promise<string> | undefined;
  const dummy = (): Promise<string> => (dummyHash ??= hashPassword(randomUUID(), argon));

  const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
    const h = toHttp(e);
    return reply.code(h.status).headers({ ...h.headers, 'Cache-Control': 'no-store' }).send(h.body);
  };
  const unauth = (reply: FastifyReply, cid: string): FastifyReply =>
    send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Nieprawidłowy login lub hasło.', correlation_id: cid }));

  app.post('/api/v1/auth/login', async (req, reply) => {
    const cid = randomUUID();
    const parsed = LoginRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne dane logowania.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    const { login, password } = parsed.data;
    const key = login.toLowerCase();
    const ipKey = req.ip;
    const wait = Math.max(throttle.retryAfterMs(key), ipThrottle.retryAfterMs(ipKey));
    if (wait > 0) {
      await deps.audit.append({ actor: { kind: 'system', id: SYSTEM_ACTOR }, action: 'auth.login_throttled', meta: { reason_code: 'rate_limited' } });
      return send(
        reply,
        createError({ code: 'RATE_LIMITED', message: 'Zbyt wiele nieudanych prób logowania.', correlation_id: cid, retry_after_ms: wait }),
      );
    }
    const account = await deps.accounts.findByLogin(login);
    // Stały koszt: dla nieznanego/nieaktywnego konta też liczymy hash (brak wycieku istnienia loginu).
    const hash = account?.isActive && account.passwordHash ? account.passwordHash : await dummy();
    const ok = await verifyPassword(password, hash);
    if (!account || !account.isActive || !account.passwordHash || !ok) {
      throttle.fail(key);
      ipThrottle.fail(ipKey);
      await deps.audit.append({ actor: { kind: 'system', id: SYSTEM_ACTOR }, action: 'auth.login_failed', meta: { reason_code: 'bad_credentials' } });
      return unauth(reply, cid);
    }
    throttle.reset(key);
    if (needsRehash(account.passwordHash, argon)) await deps.accounts.updatePasswordHash(account.id, await hashPassword(password, argon));
    const { token, session } = await deps.sessions.create(account.id);
    await deps.audit.append({ actor: { kind: 'human', id: account.id }, action: 'auth.login', meta: { result: 'ok' } });
    return reply
      .code(200)
      .headers({ 'Set-Cookie': sessionCookie(deps.secureCookies, token, Math.floor(ABSOLUTE_TTL_MS / 1000)), 'Cache-Control': 'no-store' })
      .send(sessionInfo(session, account));
  });

  app.get('/api/v1/auth/me', async (req, reply) => {
    const ctx = await resolveSessionContext(req, deps);
    if (!ctx) {
      return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak aktywnej sesji.', correlation_id: randomUUID() }));
    }
    return reply.code(200).header('Cache-Control', 'no-store').send(sessionInfo(ctx.session, ctx.account));
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const cid = randomUUID();
    const ctx = await resolveSessionContext(req, deps);
    if (!ctx) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak aktywnej sesji.', correlation_id: cid }));
    if (!csrfEqual(req.headers['x-csrf-token'], ctx.session.csrfToken)) {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak lub niepoprawny nagłówek X-CSRF-Token.', correlation_id: cid }));
    }
    await deps.sessions.revoke(ctx.token);
    await deps.audit.append({ actor: { kind: 'human', id: ctx.account.id }, action: 'auth.logout', meta: { result: 'ok' } });
    return reply.code(204).headers({ 'Set-Cookie': clearCookie(deps.secureCookies), 'Cache-Control': 'no-store' }).send();
  });
}
