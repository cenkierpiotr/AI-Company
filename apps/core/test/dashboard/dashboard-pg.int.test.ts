// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { FakeClock } from '@acos/testing';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerDashboardRoutes, type DashboardDto, type DashboardIdentity } from '../../src/dashboard/index.js';
import { PgInboxStore } from '../../src/inbox/pg-store.js';
import { PgBaselineStore } from '../../src/metrics/baseline.js';
import { PgProcessMetricsStore } from '../../src/metrics/process-metrics.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let app: FastifyInstance;
const A1 = randomUUID();
const A2 = randomUUID();
let role: DashboardIdentity['role'] | 'none' = 'admin';

async function enqueue(agentId: string, type: string, preview = true): Promise<string> {
  const intentId = randomUUID();
  await pool.query(
    `INSERT INTO intents (id, type, envelope, status, requires_content_preview, decided_by, decided_at)
     VALUES ($1, $2, '{}'::jsonb, 'drafted', $3, 'policy-engine', now())`,
    [intentId, type, preview],
  );
  await new PgInboxStore(pool, { rng: () => 1 }).enqueue({ intentId, agentId, type, requiresContentPreview: preview, taint: 'internal', payload: {} });
  return intentId;
}

async function get(): Promise<{ status: number; body: DashboardDto }> {
  const res = await app.inject({ method: 'GET', url: '/api/v1/dashboard' });
  return { status: res.statusCode, body: res.json() as DashboardDto };
}

beforeAll(async () => {
  db = await createTestDb('dashboard-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
  app = Fastify();
  registerDashboardRoutes(app, {
    inbox: new PgInboxStore(pool, { rng: () => 1 }),
    metrics: new PgProcessMetricsStore(pool),
    baseline: new PgBaselineStore(pool),
    clock: new FakeClock(new Date('2026-12-06T10:00:00Z')),
    authenticate: async () => (role === 'none' ? undefined : { id: 'u1', role }),
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await pool.end();
  await db.drop();
});

describe('Pulpit: agregat na Postgresie', () => {
  it('pusta baza: zero oczekujących, brak agentów (null), ekonomia z zerami', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.generated_at).toBe('2026-12-06T10:00:00.000Z');
    expect(body.kpi).toEqual({ waiting_count: 0, ai_agents: null, human_employees: null, revenue_minor: null });
    expect(body.waiting.items).toEqual([]);
    expect(body.waiting.by_zone).toEqual({ critical: 0, attention: 0, routine: 0 });
    expect(body.economics).toMatchObject({ invoices: 0, costPerInvoiceMinor: null, timeSavedVsBaseline: null });
  });

  it('brak uwierzytelnienia daje 401', async () => {
    role = 'none';
    expect((await get()).status).toBe(401);
    role = 'admin';
  });

  it('liczy oczekujące i zdecydowane per agent, sumy stref zgadzają się z liczbą oczekujących', async () => {
    const i1 = await enqueue(A1, 'send_email');
    await enqueue(A1, 'send_email');
    await enqueue(A1, 'invoice.post');
    await enqueue(A2, 'send_email');
    // Decyzja człowieka na pierwszej pozycji A1 (approvals_decision_complete wymaga approvera).
    const person = randomUUID();
    await pool.query(`INSERT INTO people (id, kind) VALUES ($1, 'human')`, [person]);
    const acc = await pool.query(`INSERT INTO user_accounts (person_id, login, role) VALUES ($1, 'dash-approver', 'approver') RETURNING id`, [person]);
    await pool.query(`UPDATE approvals SET status = 'approved_draft', approver_id = $2, decided_at = now() WHERE intent_id = $1`, [i1, (acc.rows[0] as { id: string }).id]);

    const { body } = await get();
    expect(body.kpi.waiting_count).toBe(3);
    expect(body.kpi.ai_agents).toBe(2);
    const zones = body.waiting.by_zone;
    expect((zones['critical'] ?? 0) + (zones['attention'] ?? 0) + (zones['routine'] ?? 0)).toBe(3);
    const byId = Object.fromEntries(body.agents.map((a) => [a.id, a]));
    expect(byId[A1]).toMatchObject({ pending: 2, decided: 1, photo_ref: null });
    expect(byId[A2]).toMatchObject({ pending: 1, decided: 0 });
    expect(body.waiting.items).toHaveLength(3);
    expect(body.waiting.items.every((x) => typeof x.created_at === 'string' && x.zone.length > 0)).toBe(true);
  });

  it('lista oczekujących jest przycięta do 8 pozycji, licznik pokazuje wszystkie', async () => {
    for (let i = 0; i < 8; i++) await enqueue(A2, 'send_email');
    const { body } = await get();
    expect(body.kpi.waiting_count).toBe(11);
    expect(body.waiting.items).toHaveLength(8);
  });

  it('ekonomia: mediana, koszt na fakturę, odsetek bez edycji i oszczędność względem bazy (tylko admin/compliance)', async () => {
    const m = new PgProcessMetricsStore(pool);
    const row = (humanSeconds: number, edited: boolean, cost: number) => ({
      invoiceId: randomUUID(), tokensIn: 100, tokensOut: 50, tokenCostMinor: cost, infraCostMinor: 10, humanSeconds, decisions: 1, edited,
    });
    await m.upsert(row(60, false, 20));
    await m.upsert(row(90, true, 30));
    await m.upsert(row(120, false, 40));
    await new PgBaselineStore(pool).add({
      invoiceRef: 'FV-1', startedAt: new Date('2026-12-01T08:00:00Z'), finishedAt: new Date('2026-12-01T08:05:00Z'), person: 'p1', steps: [], durationSeconds: 300,
    });
    const { body } = await get();
    expect(body.economics?.invoices).toBe(3);
    expect(body.economics?.medianHumanSecondsPerInvoice).toBe(90);
    expect(body.economics?.costPerInvoiceMinor).toBeCloseTo(40, 5);
    expect(body.economics?.uneditedRate).toBeCloseTo(2 / 3, 5);
    expect(body.economics?.timeSavedVsBaseline).toBeCloseTo(0.7, 5);

    role = 'compliance';
    expect((await get()).body.economics?.invoices).toBe(3);
    for (const r of ['viewer', 'approver'] as const) {
      role = r;
      expect((await get()).body.economics).toBeNull();
    }
    role = 'admin';
  });

  it('powyżej 200 pozycji liczniki i agenci pochodzą z agregatów bazy (bez limitu)', async () => {
    const before = (await get()).body;
    const a1Before = before.agents.find((a) => a.id === A1)?.pending ?? 0;
    for (let i = 0; i < 205; i++) await enqueue(A1, 'send_email');
    const { body } = await get();
    expect(body.kpi.waiting_count).toBe(before.kpi.waiting_count + 205);
    const zones = body.waiting.by_zone;
    expect((zones['critical'] ?? 0) + (zones['attention'] ?? 0) + (zones['routine'] ?? 0)).toBe(body.kpi.waiting_count);
    expect(body.agents.find((a) => a.id === A1)?.pending).toBe(a1Before + 205);
    expect(body.waiting.items).toHaveLength(8);
  }, 60_000);
});
