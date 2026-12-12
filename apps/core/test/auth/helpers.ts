import type { AuditEntry, AuditSink } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import Fastify, { type FastifyInstance } from 'fastify';
import { InMemoryAccountStore } from '../../src/auth/accounts.js';
import { registerAuthRoutes } from '../../src/auth/login.js';
import { hashPassword } from '../../src/auth/password.js';
import { InMemorySessionStore, SessionService } from '../../src/auth/sessions.js';
import type { Role } from '../../src/auth/tokens.js';

export const FAST_ARGON = { memory: 64, passes: 1 } as const;
export const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
export const VIEWER_ID = '22222222-2222-4222-8222-222222222222';
export const PASSWORD = 'correct horse battery';

export class RecordingAudit implements AuditSink {
  entries: AuditEntry[] = [];
  async append(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

export async function makeAuth(opts: { secure?: boolean } = {}) {
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const accounts = new InMemoryAccountStore();
  const hash = await hashPassword(PASSWORD, FAST_ARGON);
  const add = (id: string, login: string, role: Role, active = true) =>
    accounts.add({ id, personId: `p-${id}`, login, role, isActive: active, passwordHash: hash });
  add(ADMIN_ID, 'admin', 'admin');
  add(VIEWER_ID, 'viewer', 'viewer');
  add('33333333-3333-4333-8333-333333333333', 'zablokowany', 'viewer', false);
  const sessions = new SessionService({ store: new InMemorySessionStore(), clock });
  const audit = new RecordingAudit();
  const app: FastifyInstance = Fastify({ logger: false });
  registerAuthRoutes(app, { accounts, sessions, audit, clock, secureCookies: opts.secure ?? true, argon: FAST_ARGON });
  return { app, clock, accounts, sessions, audit };
}

export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const line = Array.isArray(raw) ? String(raw[0]) : String(raw);
  return line.split(';')[0] ?? '';
}
