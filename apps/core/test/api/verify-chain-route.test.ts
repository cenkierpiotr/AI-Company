import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { registerVerifyChainRoute } from '../../src/api/verify-chain.js';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../../src/auth/tokens.js';
import { FakePool } from '../audit/fake-pool.js';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';

async function setup() {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  await secrets.set(AUDIT_KEY_NAME, Buffer.alloc(32, 3));
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const pool = new FakePool();
  const sink = new PgAuditSink({ pool, secrets, clock });
  const tokens = new TokenService({ secrets, clock });
  const app = buildApp({
    checks: { postgres: async () => {}, nats: async () => {} },
    register: (a) => registerVerifyChainRoute(a, { pool, authenticate: bearerAuthenticator(tokens) }),
  });
  const admin = await tokens.sign({ person_id: 'p', role: 'admin' }, 60);
  const viewer = await tokens.sign({ person_id: 'p', role: 'viewer' }, 60);
  return { app, pool, sink, admin, viewer };
}

describe('GET /api/v1/audit/verify-chain', () => {
  it('wymaga uwierzytelnienia i roli admin', async () => {
    const s = await setup();
    expect((await s.app.inject({ method: 'GET', url: '/api/v1/audit/verify-chain' })).statusCode).toBe(401);
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/audit/verify-chain', headers: { authorization: `Bearer ${s.viewer}` } });
    expect(r.statusCode).toBe(403);
  });

  it('zwraca ok:true i długość łańcucha', async () => {
    const s = await setup();
    const actor = { kind: 'system' as const, id: '00000000-0000-4000-8000-000000000001' };
    await s.sink.append({ actor, action: 'a.one' });
    await s.sink.append({ actor, action: 'a.two' });
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/audit/verify-chain', headers: { authorization: `Bearer ${s.admin}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, length: 2 });
  });

  it('po ręcznej modyfikacji wpisu zwraca ok:false z pozycją i powodem', async () => {
    const s = await setup();
    const actor = { kind: 'system' as const, id: '00000000-0000-4000-8000-000000000001' };
    await s.sink.append({ actor, action: 'a.one' });
    await s.sink.append({ actor, action: 'a.two' });
    s.pool.rows[0]!.action = 'a.zmieniona';
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/audit/verify-chain', headers: { authorization: `Bearer ${s.admin}` } });
    expect(r.json()).toMatchObject({ ok: false, broken_at_seq: 1 });
    expect(typeof r.json().reason).toBe('string');
  });
});
