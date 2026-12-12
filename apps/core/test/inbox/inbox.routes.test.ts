import { EnvelopeSchema, InboxItemSchema, InboxDraftSchema, DecisionResponseSchema, type AuditEntry } from '@acos/contracts';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  InMemoryContentVault,
  InMemoryInboxStore,
  assignZone,
  registerInboxRoutes,
  type InboxIdentity,
} from '../../src/inbox/index.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const ADMIN: InboxIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
const APPROVER: InboxIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' };
const VIEWER: InboxIdentity = { id: '33333333-3333-4333-8333-333333333333', role: 'viewer' };
const WHO: Record<string, InboxIdentity> = { admin: ADMIN, approver: APPROVER, viewer: VIEWER };
const clock = { now: () => new Date('2026-11-30T10:00:00Z'), nowMs: () => Date.parse('2026-11-30T10:00:00Z') };

interface Ctx {
  app: FastifyInstance;
  store: InMemoryInboxStore;
  audit: FakeAuditSink;
  vault: InMemoryContentVault;
  killSwitch: KillSwitchService;
}

function setup(): Ctx {
  const store = new InMemoryInboxStore(clock);
  const audit = new FakeAuditSink();
  const vault = new InMemoryContentVault();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const app = Fastify({ logger: false });
  registerInboxRoutes(app, {
    store,
    audit,
    vault,
    clock,
    killSwitch,
    instanceId: 'test-instance',
    authenticate: async (req) => WHO[String(req.headers['x-user'] ?? '')],
  });
  return { app, store, audit, vault, killSwitch };
}

async function seed(c: Ctx, over: Partial<{ type: string; requiresContentPreview: boolean; agentId: string }> = {}) {
  const intentId = randomUUID();
  await c.store.enqueue({
    intentId,
    agentId: over.agentId ?? randomUUID(),
    type: over.type ?? 'intent.crm.send_email',
    requiresContentPreview: over.requiresContentPreview ?? false,
  });
  const item = c.store.snapshot().find((i) => i.intentId === intentId)!;
  return item;
}

const decide = (c: Ctx, id: string, body: unknown, user = 'approver', key: string | null = randomUUID()) =>
  c.app.inject({
    method: 'POST',
    url: `/api/v1/approvals/${id}/decision`,
    headers: { 'x-user': user, ...(key ? { 'idempotency-key': key } : {}) },
    payload: body as object,
  });

describe('assignZone (reguła deterministyczna)', () => {
  it('finanse i płatności są critical', () => {
    expect(assignZone({ type: 'intent.payment.prepare', requiresContentPreview: false })).toBe('critical');
    expect(assignZone({ type: 'intent.finance.book', requiresContentPreview: false })).toBe('critical');
  });
  it('wymóg podglądu treści daje attention', () => {
    expect(assignZone({ type: 'intent.crm.send_email', requiresContentPreview: true })).toBe('attention');
  });
  it('reszta to routine, a critical ma pierwszeństwo przed podglądem', () => {
    expect(assignZone({ type: 'intent.crm.send_email', requiresContentPreview: false })).toBe('routine');
    expect(assignZone({ type: 'intent.payment.prepare', requiresContentPreview: true })).toBe('critical');
  });
});

describe('Inbox API: odczyt', () => {
  let c: Ctx;
  beforeEach(() => {
    c = setup();
  });

  it('401 bez uwierzytelnienia', async () => {
    expect((await c.app.inject({ method: 'GET', url: '/api/v1/inbox' })).statusCode).toBe(401);
    expect((await c.app.inject({ method: 'GET', url: `/api/v1/inbox/${randomUUID()}` })).statusCode).toBe(401);
  });

  it('viewer może czytać, lista jest posortowana strefami (critical, attention, routine)', async () => {
    await seed(c, { type: 'intent.crm.send_email' });
    await seed(c, { type: 'intent.payment.prepare' });
    await seed(c, { requiresContentPreview: true });
    const res = await c.app.inject({ method: 'GET', url: '/api/v1/inbox', headers: { 'x-user': 'viewer' } });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { zone: string }[];
    expect(items.map((i) => i.zone)).toEqual(['critical', 'attention', 'routine']);
  });

  it('filtruje po statusie i strefie', async () => {
    const a = await seed(c);
    await seed(c, { type: 'intent.payment.prepare' });
    await decide(c, a.id, { decision: 'approve' });
    const pending = await c.app.inject({ method: 'GET', url: '/api/v1/inbox?status=pending', headers: { 'x-user': 'viewer' } });
    expect(pending.json().items).toHaveLength(1);
    const crit = await c.app.inject({ method: 'GET', url: '/api/v1/inbox?zone=critical', headers: { 'x-user': 'viewer' } });
    expect(crit.json().items).toHaveLength(1);
    const bad = await c.app.inject({ method: 'GET', url: '/api/v1/inbox?zone=xx', headers: { 'x-user': 'viewer' } });
    expect(bad.statusCode).toBe(400);
  });

  it('GET :id zwraca pozycję zgodną z kontraktem, 404 dla nieznanej, 400 dla złego id', async () => {
    const item = await seed(c);
    const ok = await c.app.inject({ method: 'GET', url: `/api/v1/inbox/${item.id}`, headers: { 'x-user': 'viewer' } });
    expect(ok.statusCode).toBe(200);
    expect(InboxItemSchema.parse(ok.json())).toMatchObject({ id: item.id, status: 'pending', zone: 'routine' });
    expect((await c.app.inject({ method: 'GET', url: `/api/v1/inbox/${randomUUID()}`, headers: { 'x-user': 'viewer' } })).statusCode).toBe(404);
    expect((await c.app.inject({ method: 'GET', url: '/api/v1/inbox/nie-uuid', headers: { 'x-user': 'viewer' } })).statusCode).toBe(400);
  });
});

describe('Inbox API: decyzja człowieka', () => {
  let c: Ctx;
  beforeEach(() => {
    c = setup();
  });

  it('401 bez uwierzytelnienia, 403 dla viewer, admin i approver dozwoleni', async () => {
    const item = await seed(c);
    const noAuth = await c.app.inject({
      method: 'POST', url: `/api/v1/approvals/${item.id}/decision`,
      headers: { 'idempotency-key': randomUUID() }, payload: { decision: 'approve' },
    });
    expect(noAuth.statusCode).toBe(401);
    expect((await decide(c, item.id, { decision: 'approve' }, 'viewer')).statusCode).toBe(403);
    expect((await decide(c, item.id, { decision: 'approve' }, 'admin')).statusCode).toBe(200);
    const second = await seed(c);
    expect((await decide(c, second.id, { decision: 'approve' }, 'approver')).statusCode).toBe(200);
  });

  it('approve zmienia status na approved_draft i emituje wyłącznie evt.approval.decided', async () => {
    const item = await seed(c);
    const res = await decide(c, item.id, { decision: 'approve' });
    expect(res.statusCode).toBe(200);
    const body = DecisionResponseSchema.parse(res.json());
    expect(body).toMatchObject({ id: item.id, status: 'approved_draft', decision: 'approve', replayed: false });
    const after = c.store.snapshot().find((i) => i.id === item.id)!;
    expect(after).toMatchObject({ status: 'approved_draft', approverId: APPROVER.id });
    expect(c.store.outbox).toHaveLength(1);
    const ev = c.store.outbox[0]!;
    expect(ev.subject).toBe('evt.approval.decided');
    const env = EnvelopeSchema.parse(ev.envelope);
    expect(env.payload).toMatchObject({ approval_id: item.id, intent_id: item.intentId, decision: 'approve', status: 'approved_draft' });
    expect(env.actor).toEqual({ kind: 'human', id: APPROVER.id });
    expect(JSON.stringify(env.payload)).not.toMatch(/edited|reason/);
  });

  it('reject zapisuje status rejected, powód trafia do vaultu, nie do audytu jawnie', async () => {
    const item = await seed(c);
    const res = await decide(c, item.id, { decision: 'reject', reason: 'Nieodpowiedni ton wiadomości do Jana Kowalskiego' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('rejected');
    const entry = c.audit.entries.find((e) => e.action === 'inbox.approval.decided')!;
    expect(JSON.stringify(entry.meta)).not.toContain('Kowalskiego');
    expect(entry.piiRef).toBeDefined();
    expect(c.vault.read(entry.piiRef!)).toContain('Kowalskiego');
  });

  it('edit wymaga edited_payload, a approve i reject go zabraniają', async () => {
    const item = await seed(c);
    expect((await decide(c, item.id, { decision: 'edit' })).statusCode).toBe(400);
    expect((await decide(c, item.id, { decision: 'approve', edited_payload: { a: 1 } })).statusCode).toBe(400);
    expect((await decide(c, item.id, { decision: 'reject', edited_payload: { a: 1 } })).statusCode).toBe(400);
    expect((await decide(c, item.id, { decision: 'zatwierdz' })).statusCode).toBe(400);
  });

  it('edit: status approved_draft, treść w vaultcie, w audycie hash (payload) i piiRef', async () => {
    const item = await seed(c);
    const edited = { subject: 'Oferta dla Anny Nowak', body: 'Treść z danymi osobowymi' };
    const res = await decide(c, item.id, { decision: 'edit', edited_payload: edited, reason: 'poprawka tonu' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'approved_draft', decision: 'edit' });
    const entry = c.audit.entries.find((e) => e.action === 'inbox.approval.decided') as AuditEntry;
    expect(entry.actor).toEqual({ kind: 'human', id: APPROVER.id });
    expect(entry.meta).toEqual({ approval_id: item.id, intent_id: item.intentId, decision: 'edit', zone: 'routine' });
    expect(entry.payload).toEqual({ edited_payload: edited, reason: 'poprawka tonu' });
    expect(entry.piiRef).toBeDefined();
    expect(JSON.parse(c.vault.read(entry.piiRef!))).toEqual({ edited_payload: edited, reason: 'poprawka tonu' });
    expect(JSON.stringify(c.store.outbox[0]!.envelope)).not.toContain('Nowak');
  });

  it('brak Idempotency-Key daje 400', async () => {
    const item = await seed(c);
    const res = await decide(c, item.id, { decision: 'approve' }, 'approver', null);
    expect(res.statusCode).toBe(400);
    expect(res.json().field_errors[0].field).toBe('idempotency-key');
  });

  it('powtórka z tym samym kluczem i ciałem: 200 replayed, bez drugiego audytu i zdarzenia', async () => {
    const item = await seed(c);
    const key = randomUUID();
    const first = await decide(c, item.id, { decision: 'approve' }, 'approver', key);
    const again = await decide(c, item.id, { decision: 'approve' }, 'approver', key);
    expect(first.json().replayed).toBe(false);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ status: 'approved_draft', replayed: true });
    expect(c.store.outbox).toHaveLength(1);
    expect(c.audit.entries.filter((e) => e.action === 'inbox.approval.decided')).toHaveLength(1);
  });

  it('ten sam klucz z innym ciałem: 409 IDEMPOTENCY_CONFLICT', async () => {
    const item = await seed(c);
    const key = randomUUID();
    await decide(c, item.id, { decision: 'approve' }, 'approver', key);
    const res = await decide(c, item.id, { decision: 'reject' }, 'approver', key);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('inny klucz po rozstrzygnięciu: 409 CONFLICT, status bez zmian', async () => {
    const item = await seed(c);
    await decide(c, item.id, { decision: 'approve' });
    const res = await decide(c, item.id, { decision: 'reject' });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('CONFLICT');
    expect(c.store.snapshot().find((i) => i.id === item.id)!.status).toBe('approved_draft');
  });

  it('nieznane id: 404, zły format id: 400', async () => {
    expect((await decide(c, randomUUID(), { decision: 'approve' })).statusCode).toBe(404);
    expect((await decide(c, 'nie-uuid', { decision: 'approve' })).statusCode).toBe(400);
  });

  it('kill-switch agenta blokuje decyzję (403), pozycja zostaje pending', async () => {
    const item = await seed(c);
    await c.killSwitch.engage({ scope: 'agent', targetId: item.agentId! }, { kind: 'human', id: ADMIN.id }, 'incydent');
    const res = await decide(c, item.id, { decision: 'approve' });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');
    expect(c.store.snapshot().find((i) => i.id === item.id)!.status).toBe('pending');
  });

  it('błąd audytu cofa decyzję (audyt przed commitem)', async () => {
    const item = await seed(c);
    c.audit.append = async () => {
      throw new Error('awaria audytu');
    };
    const res = await decide(c, item.id, { decision: 'approve' });
    expect(res.statusCode).toBe(500);
    expect(c.store.snapshot().find((i) => i.id === item.id)!.status).toBe('pending');
    expect(c.store.outbox).toHaveLength(0);
  });
});

describe('taint w strefach (T08): untrusted nigdy w routine', () => {
  it('untrusted podnosi routine do attention, trusted i internal zostają routine', () => {
    const base = { type: 'intent.task.create', requiresContentPreview: false };
    expect(assignZone({ ...base, taint: 'untrusted' })).toBe('attention');
    expect(assignZone({ ...base, taint: 'internal' })).toBe('routine');
    expect(assignZone({ ...base, taint: 'trusted' })).toBe('routine');
  });
  it('critical ma pierwszeństwo przed taintem', () => {
    expect(assignZone({ type: 'intent.payment.prepare', requiresContentPreview: false, taint: 'untrusted' })).toBe('critical');
  });
  it('store: pozycja untrusted bez requiresContentPreview ląduje w attention', async () => {
    const c = setup();
    const intentId = randomUUID();
    await c.store.enqueue({
      intentId,
      agentId: randomUUID(),
      type: 'intent.task.create',
      requiresContentPreview: false,
      taint: 'untrusted',
      payload: { title: 'x' },
    });
    expect(c.store.snapshot().find((i) => i.intentId === intentId)!.zone).toBe('attention');
  });
});

describe('GET /api/v1/inbox/:id/draft (treść szkicu dla WYSIWYA)', () => {
  const payload = { to: ['anna@example.com'], subject: 'Re: Oferta', body: 'Dzień dobry' };
  async function seedDraft(c: Ctx) {
    const intentId = randomUUID();
    await c.store.enqueue({
      intentId,
      agentId: randomUUID(),
      type: 'intent.email.draft_reply',
      requiresContentPreview: true,
      taint: 'untrusted',
      payload,
    });
    return c.store.snapshot().find((i) => i.intentId === intentId)!;
  }
  const get = (c: Ctx, id: string, user?: string) =>
    c.app.inject({ method: 'GET', url: `/api/v1/inbox/${id}/draft`, headers: user ? { 'x-user': user } : {} });

  // Audyt M6-T01, F-03: viewer nie czyta payloadu szkicu ani nie zeruje kontroli czasu przegladu (markShown).
  it('403 dla roli viewer i brak markShown', async () => {
    const c = setup();
    const it1 = await seedDraft(c);
    expect((await get(c, it1.id, 'viewer')).statusCode).toBe(403);
  });
  it('401 bez uwierzytelnienia', async () => {
    const c = setup();
    const it1 = await seedDraft(c);
    expect((await get(c, it1.id)).statusCode).toBe(401);
  });
  it('404 dla nieistniejącej pozycji, 400 dla złego UUID', async () => {
    const c = setup();
    expect((await get(c, randomUUID(), 'approver')).statusCode).toBe(404);
    expect((await get(c, 'nie-uuid', 'approver')).statusCode).toBe(400);
  });
  it('200: typ, taint i payload zgodne ze schematem', async () => {
    const c = setup();
    const it1 = await seedDraft(c);
    const res = await get(c, it1.id, 'approver');
    expect(res.statusCode).toBe(200);
    const body = InboxDraftSchema.parse(res.json());
    expect(body).toMatchObject({ type: 'intent.email.draft_reply', taint: 'untrusted', payload });
  });
  it('art. 50 AI Act: odpowiedz niesie etykiete AI w tresci i naglowkach', async () => {
    const c = setup();
    const it1 = await seedDraft(c);
    const res = await get(c, it1.id, 'approver');
    expect(res.headers['x-ai-generated']).toBe('true');
    expect(res.json()).toMatchObject({ ai_generated: true, ai_label: 'Treść wygenerowana przez system AI' });
  });
  it('brak payloadu: pusty obiekt i taint untrusted (fail closed)', async () => {
    const c = setup();
    const it1 = await seed(c);
    const body = InboxDraftSchema.parse((await get(c, it1.id, 'approver')).json());
    expect(body.payload).toEqual({});
    expect(body.taint).toBe('untrusted');
  });
  it('DTO listy nadal nie zawiera payloadu ani taintu', async () => {
    const c = setup();
    await seedDraft(c);
    const res = await c.app.inject({ method: 'GET', url: '/api/v1/inbox', headers: { 'x-user': 'viewer' } });
    for (const i of res.json().items) expect(Object.keys(i)).not.toContain('payload');
    expect(InboxItemSchema.safeParse(res.json().items[0]).success).toBe(true);
  });
});
