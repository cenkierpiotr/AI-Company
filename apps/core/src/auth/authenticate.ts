import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { AccountStore } from './accounts.js';
import { cookieName, readCookie } from './cookies.js';
import type { Session, SessionService } from './sessions.js';
import type { Identity } from './tokens.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfEqual(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SessionContext {
  token: string;
  session: Session;
  account: NonNullable<Awaited<ReturnType<AccountStore['findById']>>>;
}

// Sesja z cookie (bez sprawdzania CSRF). Konto nieaktywne lub usunięte unieważnia sesję.
export async function resolveSessionContext(
  req: FastifyRequest,
  deps: { sessions: SessionService; accounts: AccountStore; secureCookies: boolean },
): Promise<SessionContext | undefined> {
  const token = readCookie(req, cookieName(deps.secureCookies));
  if (!token) return undefined;
  const session = await deps.sessions.resolve(token);
  if (!session) return undefined;
  const account = await deps.accounts.findById(session.accountId);
  if (!account || !account.isActive) return undefined;
  return { token, session, account };
}

export interface AuthenticatorDeps {
  bearer: (req: FastifyRequest) => Promise<Identity | undefined>;
  sessions: SessionService;
  accounts: AccountStore;
  secureCookies: boolean;
}

// Jedna funkcja uwierzytelniania dla wszystkich tras: Bearer (agenci, integracje) albo cookie sesji UI.
// Dla cookie metody zmieniające stan wymagają zgodnego X-CSRF-Token; Bearer CSRF nie dotyczy.
export function createAuthenticator(deps: AuthenticatorDeps): (req: FastifyRequest) => Promise<Identity | undefined> {
  return async (req) => {
    if (typeof req.headers.authorization === 'string') {
      const id = await deps.bearer(req);
      if (id?.kind !== 'human') return id;
      // F-09/F-12: rola i aktywność z konta w chwili żądania (rewokacja bez czekania na TTL), ID kanoniczne jak w cookie.
      const account = await deps.accounts.findByPersonId(id.personId);
      if (!account || !account.isActive) return undefined;
      return { kind: 'human', personId: account.personId, role: account.role, accountId: account.id, login: account.login };
    }
    const ctx = await resolveSessionContext(req, deps);
    if (!ctx) return undefined;
    if (!SAFE_METHODS.has(req.method.toUpperCase()) && !csrfEqual(req.headers['x-csrf-token'], ctx.session.csrfToken)) {
      return undefined;
    }
    return { kind: 'human', personId: ctx.account.personId, role: ctx.account.role, accountId: ctx.account.id, login: ctx.account.login };
  };
}
