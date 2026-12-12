import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../../src/auth/tokens.js';
import { registerSystemStateRoute, type SystemStatePorts } from '../../src/api/system-state.js';
import { buildApp } from '../../src/app.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';

const checks = { postgres: async () => {}, nats: async () => {} };

async function setup(over: Partial<SystemStatePorts> = {}) {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  const clock = new FakeClock(new Date('2026-12-01T21:30:00.000Z')); // 22:30 Europe/Warsaw
  const tokens = new TokenService({ secrets, clock });
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), new FakeAuditSink());
  const ports: SystemStatePorts = {
    authenticate: bearerAuthenticator(tokens),
    clock,
    killSwitch,
    nightMode: async () => ({ enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' }) as NightModeSettings,
    outboxCounts: async () => ({ pending: 3, dead: 2 }),
    llmBudget: { dailyLimitPerAgent: 100, usageToday: async () => [{ agentId: 'a-1', calls: 42 }] },
    breakers: async () => [{ name: 'llm.codix', open: false }],
    ...over,
  };
  const app = buildApp({ checks, register: (a) => registerSystemStateRoute(a, ports) });
  const admin = await tokens.sign({ person_id: 'p-1', role: 'admin' }, 600);
  const viewer = await tokens.sign({ person_id: 'p-2', role: 'viewer' }, 600);
  const service = await tokens.sign({ agent_id: 'a-1' }, 600);
  return { app, killSwitch, clock, ports, admin, viewer, service };
}

describe('GET /api/v1/system/state', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });

  it('bez uwierzytelnienia daje 401', async () => {
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state' });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('odrzuca tożsamość serwisową (tylko ludzie)', async () => {
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.service}` } });
    expect(r.statusCode).toBe(403);
  });

  it('widoczny dla viewer: outbox, DLQ, cisza nocna z godziną wg TZ, kill-switch, budżet LLM, breakery', async () => {
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.viewer}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      outbox: { pending: 3, dead: 2 },
      kill_switch: { active: [] },
      night_mode: { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw', active: true },
      llm: { daily_limit_per_agent: 100, usage_today: [{ agent_id: 'a-1', calls: 42 }] },
      breakers: [{ name: 'llm.codix', open: false }],
    });
  });

  it('aktywny kill-switch widoczny jako scope/target bez reason (PII)', async () => {
    await s.killSwitch.engage({ scope: 'agent', targetId: 'a-1' }, { kind: 'human', id: 'u-1' }, 'sekretne powody z PII');
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.admin}` } });
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.kill_switch).toEqual({ active: [{ scope: 'agent', target_id: 'a-1' }] });
    expect(JSON.stringify(body)).not.toContain('sekretne');
  });

  it('cisza nocna liczona w strefie z ustawień, nie procesu (22:30 UTC zima = aktywna)', async () => {
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.viewer}` } });
    expect(r.json().night_mode.active).toBe(true);
  });

  it('cisza nieaktywna w dzień wg Europe/Warsaw', async () => {
    s = await setup({ clock: new FakeClock(new Date('2026-12-01T10:00:00Z')) }); // 11:00 Warszawa
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.viewer}` } });
    expect(r.json().night_mode.active).toBe(false);
  });

  it('brak ustawienia night_mode nie psuje odpowiedzi (nieaktywna, domyślna)', async () => {
    s = await setup({ nightMode: async () => undefined });
    const r = await s.app.inject({ method: 'GET', url: '/api/v1/system/state', headers: { authorization: `Bearer ${s.viewer}` } });
    expect(r.statusCode).toBe(200);
    expect(r.json().night_mode).toEqual({ enabled: false, start: null, end: null, tz: null, active: false });
  });
});
