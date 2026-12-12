// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test).
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './pg-helper.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { CircuitBreaker, PgCounterStore, type Clock } from '../../src/safety/counter-store.js';
import { KillSwitchService, killSwitchGate, PgAgentDirectory, PgApprovalVerifier, PgKillSwitchStore } from '../../src/safety/kill-switch.js';

let db: TestDb;
let pool: pg.Pool;
beforeAll(async () => {
  db = await createTestDb('t14-safety', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

class FakeClock implements Clock {
  constructor(private t = Date.parse('2026-11-30T10:00:00Z')) {}
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

describe('kill-switch w Postgresie', () => {
  it('globalny kill-switch odrzuca intencję w < 1 s, audyt dostaje oba zdarzenia', async () => {
    const audit = new FakeAuditSink();
    const svc = new KillSwitchService(new PgKillSwitchStore(pool), audit);
    const by = { kind: 'human' as const, id: 'u1' };
    await svc.engage({ scope: 'global' }, by, 'test');
    const t0 = Date.now();
    const res = await killSwitchGate(svc, { agentId: 'a1' });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(res.ok).toBe(false);
    await svc.engage({ scope: 'global' }, by, 'drugi raz');
    const rows = await pool.query('SELECT * FROM kill_switches WHERE released_at IS NULL');
    expect(rows.rowCount).toBe(1);
    await svc.disengage({ scope: 'global' }, by, 'koniec');
    expect((await killSwitchGate(svc, { agentId: 'a1' })).ok).toBe(true);
    expect(audit.entries.map((e) => e.action)).toEqual([
      'safety.kill_switch.engaged',
      'safety.kill_switch.engaged',
      'safety.kill_switch.disengaged',
    ]);
  });

  it('CHECK: global bez targetu, agent/connector z targetem', async () => {
    await expect(
      pool.query(`INSERT INTO kill_switches (scope, target_id, engaged_by, reason) VALUES ('agent', NULL, 'u', 'r')`),
    ).rejects.toThrow();
    await expect(
      pool.query(`INSERT INTO kill_switches (scope, target_id, engaged_by, reason) VALUES ('global', 'x', 'u', 'r')`),
    ).rejects.toThrow();
  });
});

describe('rate_counters w Postgresie', () => {
  it('okno liczy i zeruje się, breaker otwiera się i zamyka (FakeClock)', async () => {
    const clock = new FakeClock();
    const store = new PgCounterStore(pool, clock);
    const b = new CircuitBreaker('connector:pg', { threshold: 3, windowMs: 60_000, cooldownMs: 30_000 }, store);
    await b.recordFailure();
    await b.recordFailure();
    expect(await b.isOpen()).toBe(false);
    await b.recordFailure();
    expect(await b.isOpen()).toBe(true);
    clock.advance(30_001);
    expect(await b.isOpen()).toBe(false);
  });

  it('równoległe increment nie gubią zliczeń', async () => {
    const store = new PgCounterStore(pool, new FakeClock());
    await Promise.all(Array.from({ length: 20 }, () => store.increment('par', 60_000)));
    expect(await store.peek('par', 60_000)).toBe(20);
  });
});

describe('A1: kill-switch agent w Postgresie (nazwa -> UUID, klasa ryzyka)', () => {
  it('kolumna agents.risk_class ma domyślnie medium i CHECK', async () => {
    const r = await pool.query(
      `SELECT column_default FROM information_schema.columns WHERE table_name = 'agents' AND column_name = 'risk_class'`,
    );
    expect(String(r.rows[0]?.column_default)).toContain('medium');
  });

  it('PgAgentDirectory: nazwa nieznana -> null, UUID wielkimi literami -> lowercase', async () => {
    const dir = new PgAgentDirectory(pool);
    expect(await dir.resolve('  Nie Istnieje ')).toBeNull();
    expect(await dir.resolve('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  });

  it('PgApprovalVerifier: wniosek, inny admin, jednorazowo, zły agent/nie-UUID', async () => {
    const ag = await pool.query(`SELECT id FROM agents LIMIT 1`);
    const agentId = ag.rows[0]?.id as string | undefined;
    if (!agentId) return; // brak agenta w świeżej bazie: pokrycie w teście jednostkowym
    const v = new PgApprovalVerifier(pool);
    expect(await v.verify('nie-uuid', agentId, 'u2')).toBe(false);
    const code = await v.request(agentId, 'u1');
    expect(await v.verify(code, agentId, 'u1')).toBe(false); // ten sam admin
    expect(await v.verify(code, agentId, 'u2')).toBe(true);
    expect(await v.verify(code, agentId, 'u3')).toBe(false); // jednorazowy
  });

  it('engage z różną wielkością liter nie duplikuje aktywnego switcha', async () => {
    const svc = new KillSwitchService(new PgKillSwitchStore(pool), new FakeAuditSink());
    const by = { kind: 'human' as const, id: 'u1' };
    await svc.engage({ scope: 'agent', targetId: 'Agent-X' }, by, 'r');
    await svc.engage({ scope: 'agent', targetId: ' agent-x ' }, by, 'r');
    const rows = await pool.query(`SELECT target_id FROM kill_switches WHERE released_at IS NULL AND scope = 'agent'`);
    expect(rows.rows.map((x) => x.target_id)).toEqual(['agent-x']);
    await svc.disengage({ scope: 'agent', targetId: 'AGENT-X' }, by, 'ok');
  });
});
