import type { Clock, Role } from '@acos/contracts';
import type { SecretStore } from '@acos/crypto';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';

export const API_TOKEN_KEY_NAME = 'api-token-hmac-key';

export type { Role };
export type TokenClaims = { person_id: string; role: Role } | { agent_id: string };
export type Identity =
  // accountId/login: tylko dla tożsamości z sesji UI (konto w user_accounts); Bearer ich nie ma.
  | { kind: 'human'; personId: string; role: Role; accountId?: string; login?: string }
  | { kind: 'service'; agentId: string };
// Wariant ludzki Identity (dla bram ról, które zawężają po kind).
export type HumanIdentity = Extract<Identity, { kind: 'human' }>;

const ROLES: readonly string[] = ['admin', 'approver', 'viewer'];

export interface TokenServiceDeps {
  secrets: SecretStore;
  clock: Clock;
  keyName?: string;
  /** Identyfikator klucza podpisu (naglowek `kid`); domyslnie 'k1'. */
  kid?: string;
  /**
   * Rotacja kluczy: mapa kid -> nazwa sekretu dla kluczy poprzednich (tylko weryfikacja).
   * Token z nieznanym `kid` jest odrzucany; token bez `kid` (stary format) weryfikowany kluczem biezacym.
   */
  previousKeys?: Readonly<Record<string, string>>;
  /** Odwolanie tokenu po `jti` (np. wylogowanie, wyciek); blad sprawdzenia = odrzucenie (fail-closed). */
  isRevoked?: (jti: string) => Promise<boolean>;
}

// Bearer HS256 (JWT): klucz w SecretStore, jawnie tylko alg HS256; kazdy token ma `kid` (rotacja) i `jti` (odwolanie).
export class TokenService {
  constructor(private readonly deps: TokenServiceDeps) {}

  private get kid(): string {
    return this.deps.kid ?? 'k1';
  }

  private key(kid?: string): Promise<Buffer> {
    const name = kid === undefined || kid === this.kid ? (this.deps.keyName ?? API_TOKEN_KEY_NAME) : this.deps.previousKeys?.[kid];
    if (!name) return Promise.reject(new Error('nieznany kid'));
    return this.deps.secrets.get(name);
  }

  async sign(claims: TokenClaims, ttlSec: number): Promise<string> {
    const iat = Math.floor(this.deps.clock.nowMs() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: this.kid })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ ...claims, iat, exp: iat + ttlSec, jti: randomUUID() })).toString('base64url');
    const sig = createHmac('sha256', await this.key()).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  async verify(token: string): Promise<Identity | undefined> {
    const parts = token.split('.');
    if (parts.length !== 3) return undefined;
    const [h, p, s] = parts as [string, string, string];
    try {
      const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8')) as { alg?: unknown; kid?: unknown };
      if (header.alg !== 'HS256') return undefined;
      if (header.kid !== undefined && typeof header.kid !== 'string') return undefined;
      const expected = createHmac('sha256', await this.key(header.kid)).update(`${h}.${p}`).digest();
      const given = Buffer.from(s, 'base64url');
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
      const c = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (typeof c['exp'] !== 'number' || c['exp'] * 1000 <= this.deps.clock.nowMs()) return undefined;
      const jti = c['jti'];
      if (jti !== undefined && typeof jti !== 'string') return undefined;
      if (typeof jti === 'string' && this.deps.isRevoked && (await this.deps.isRevoked(jti))) return undefined;
      if (typeof c['person_id'] === 'string' && typeof c['role'] === 'string' && ROLES.includes(c['role'])) {
        return { kind: 'human', personId: c['person_id'], role: c['role'] as Role };
      }
      if (typeof c['agent_id'] === 'string') return { kind: 'service', agentId: c['agent_id'] };
      return undefined;
    } catch {
      return undefined;
    }
  }
}

// Jeden kanoniczny identyfikator aktora-człowieka: konto (user_accounts), a gdy brak, osoba.
export function canonicalActorId(id: HumanIdentity): string {
  return id.accountId ?? id.personId;
}

export function bearerAuthenticator(svc: TokenService): (req: FastifyRequest) => Promise<Identity | undefined> {
  return async (req) => {
    const h = req.headers.authorization;
    if (typeof h !== 'string') return undefined;
    const m = /^Bearer (\S+)$/.exec(h);
    return m?.[1] ? svc.verify(m[1]) : undefined;
  };
}
