import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ApprovalCodeService, ChatOpsApproval, InMemoryCodeStore, InMemorySubscriptionStore, registerChatOpsRoutes,
  type ChatOpsIdentity,
} from '../../src/chatops/index.js';
import { InMemoryInboxStore } from '../../src/inbox/index.js';

const APPROVER: ChatOpsIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
const VIEWER: ChatOpsIdentity = { id: '33333333-3333-4333-8333-333333333333', role: 'viewer' };
const WHO: Record<string, ChatOpsIdentity> = { approver: APPROVER, viewer: VIEWER };
const PEPPER = 'p'.repeat(40);

async function setup() {
  const clock = new FakeClock(new Date('2026-12-01T08:00:00Z'));
  const inbox = new InMemoryInboxStore(clock);
  const subs = new InMemorySubscriptionStore();
  const approval = new ChatOpsApproval({
    clock, inbox,
    codes: new ApprovalCodeService({ clock, store: new InMemoryCodeStore(), pepper: PEPPER }),
    secondFactor: { verify: async () => false },
    amountThresholdMinor: 100_000,
  });
  const app = Fastify({ logger: false });
  registerChatOpsRoutes(app, { approval, subs, authenticate: async (req) => WHO[String(req.headers['x-user'] ?? '')] });
  const intentId = randomUUID();
  await inbox.enqueue({ intentId, agentId: randomUUID(), type: 'intent.crm.send_email', requiresContentPreview: false });
  const item = inbox.snapshot().find((i) => i.intentId === intentId)!;
  return { app, subs, item };
}

const sub = { endpoint: 'https://push.example.test/abc', keys: { p256dh: 'k', auth: 'a' } };

describe('trasy chatops', () => {
  it('401 bez uwierzytelnienia i 403 dla viewera przy kodzie', async () => {
    const { app, item } = await setup();
    expect((await app.inject({ method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/code` })).statusCode).toBe(401);
    const r = await app.inject({ method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/code`, headers: { 'x-user': 'viewer' } });
    expect(r.statusCode).toBe(403);
  });

  it('subskrypcja push: zapis, walidacja https i wyrejestrowanie tylko wlasnej', async () => {
    const { app, subs } = await setup();
    const h = { 'x-user': 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/chatops/push/subscriptions', headers: h, payload: { ...sub, endpoint: 'http://x.test/a' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/chatops/push/subscriptions', headers: h, payload: sub })).statusCode).toBe(204);
    expect(await subs.listFor(VIEWER.id)).toHaveLength(1);
    await app.inject({ method: 'DELETE', url: '/api/v1/chatops/push/subscriptions', headers: { 'x-user': 'approver' }, payload: { endpoint: sub.endpoint } });
    expect(await subs.listFor(VIEWER.id)).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: '/api/v1/chatops/push/subscriptions', headers: h, payload: { endpoint: sub.endpoint } })).statusCode).toBe(204);
    expect(await subs.listFor(VIEWER.id)).toHaveLength(0);
  });

  it('kod -> zatwierdzenie; zly hash 409, ponowne uzycie kodu odrzucone', async () => {
    const { app, item } = await setup();
    const h = { 'x-user': 'approver' };
    const c = await app.inject({ method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/code`, headers: h });
    expect(c.statusCode).toBe(200);
    const { code, payload_hash } = c.json() as { code: string; payload_hash: string };
    const bad = await app.inject({
      method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/approve`, headers: h,
      payload: { code, shown_payload_hash: 'f'.repeat(64) },
    });
    expect(bad.statusCode).toBe(409);
    const ok = await app.inject({
      method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/approve`, headers: h,
      payload: { code, shown_payload_hash: payload_hash },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ id: item.id, status: 'approved_draft' });
    const again = await app.inject({
      method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/approve`, headers: h,
      payload: { code, shown_payload_hash: payload_hash },
    });
    expect([403, 409]).toContain(again.statusCode);
  });

  it('niepoprawne ciało zatwierdzenia daje 400', async () => {
    const { app, item } = await setup();
    const r = await app.inject({
      method: 'POST', url: `/api/v1/chatops/approvals/${item.id}/approve`, headers: { 'x-user': 'approver' }, payload: { code: 'x' },
    });
    expect(r.statusCode).toBe(400);
  });
});
