import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { registerDashboardRoutes, type DashboardIdentity } from '../../src/dashboard/index.js';
import { InMemoryInboxStore } from '../../src/inbox/index.js';

const clock = { now: () => new Date('2026-12-06T10:00:00Z'), nowMs: () => Date.parse('2026-12-06T10:00:00Z') };
const WHO: Record<string, DashboardIdentity> = {
  viewer: { id: randomUUID(), role: 'viewer' },
  admin: { id: randomUUID(), role: 'admin' },
};

async function setup() {
  const inbox = new InMemoryInboxStore(clock);
  const agentId = randomUUID();
  await inbox.enqueue({ intentId: randomUUID(), agentId, type: 'intent.email.draft_reply', requiresContentPreview: false });
  const app = Fastify({ logger: false });
  registerDashboardRoutes(app, {
    inbox,
    metrics: { list: async () => [] } as never,
    baseline: { list: async () => [] } as never,
    clock,
    authenticate: async (req) => WHO[String(req.headers['x-user'] ?? '')],
  });
  return { app, agentId };
}

describe('GET /api/v1/dashboard', () => {
  it('401 bez uwierzytelnienia', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/api/v1/dashboard' })).statusCode).toBe(401);
  });

  it('viewer: oczekujące i agenci, bez ekonomii, puste sekcje null', async () => {
    const { app, agentId } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/v1/dashboard', headers: { 'x-user': 'viewer' } });
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b.kpi.waiting_count).toBe(1);
    expect(b.kpi.ai_agents).toBe(1);
    expect(b.agents[0].id).toBe(agentId);
    expect(b.economics).toBeNull();
    expect(b.kpi.revenue_minor).toBeNull();
    expect(b.kpi.human_employees).toBeNull();
    expect(b.ai_ceo).toMatchObject({ title: 'Kolejka decyzji wymaga uwagi' });
    expect(b.ai_ceo.sources.length).toBeGreaterThan(0);
    expect(b.morning_report).toEqual({ date: '2026-12-06', text: 'Decyzje oczekujace: 1.' });
    expect(b.waiting.items).toHaveLength(1);
  });

  it('z zrodlami: przychod z ksiegi i naleznosci w raporcie porannym', async () => {
    const inbox = new InMemoryInboxStore(clock);
    const app = Fastify({ logger: false });
    const asked: string[] = [];
    registerDashboardRoutes(app, {
      inbox,
      clock,
      sources: {
        revenueMinor: async (period) => (asked.push(period), 12_345),
        receivables: async () => ({ openCount: 2, openMinor: 500, overdueCount: 1 }),
      },
      authenticate: async () => WHO['viewer'],
    });
    const b = (await app.inject({ method: 'GET', url: '/api/v1/dashboard' })).json();
    expect(asked).toEqual(['2026-12']);
    expect(b.kpi.revenue_minor).toBe(12_345);
    expect(b.morning_report.text).toContain('Otwarte naleznosci: 2 (po terminie: 1).');
    expect(b.morning_report.text).toContain('12345');
    expect(b.ai_ceo).toBeNull();
  });

  it('admin dostaje raport ekonomii', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/v1/dashboard', headers: { 'x-user': 'admin' } });
    expect(res.json().economics).not.toBeNull();
  });
});

describe('GET /api/v1/dashboard: powyzej 200 pozycji', () => {
  it('liczniki, strefy i agenci obejmuja cala skrzynke, lista ma tylko 8', async () => {
    const inbox = new InMemoryInboxStore(clock);
    const agentId = randomUUID();
    for (let i = 0; i < 250; i += 1) {
      await inbox.enqueue({ intentId: randomUUID(), agentId, type: 'intent.email.draft_reply', requiresContentPreview: false });
    }
    const app = Fastify({ logger: false });
    registerDashboardRoutes(app, { inbox, clock, authenticate: async () => WHO['viewer'] });
    const b = (await app.inject({ method: 'GET', url: '/api/v1/dashboard' })).json();
    expect(b.kpi.waiting_count).toBe(250);
    expect(Object.values(b.waiting.by_zone).reduce((a: number, n) => a + (n as number), 0)).toBe(250);
    expect(b.agents[0].pending).toBe(250);
    expect(b.waiting.items).toHaveLength(8);
  });
});
