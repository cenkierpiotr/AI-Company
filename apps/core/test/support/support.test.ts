import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { ChannelRegistry } from '../../src/channels/registry.js';
import { SUPPORT_AGENT_ID, SupportService, classifyText, utf8Sealer } from '../../src/support/service.js';
import { InMemorySupportStore, PgSupportStore } from '../../src/support/store.js';
import { registerSupportRoutes, type SupportIdentity } from '../../src/support/routes.js';
import { createSupport, isSupportEnabled } from '../../src/support/wire.js';
import { SupportError, type Actor, type ComplaintLink } from '../../src/support/types.js';
import { RecordingAudit } from '../p2p/helpers.js';

const T0 = Date.parse('2026-12-07T09:00:00Z'); // poniedzialek, godziny pracy
const HUMAN: Actor = { kind: 'human', id: '11111111-1111-4111-8111-111111111111' };
const AGENT: Actor = { kind: 'agent', id: SUPPORT_AGENT_ID };
const NIGHT = { enabled: true, start: '19:00', end: '07:00', tz: 'Europe/Warsaw' };

class FakeLink implements ComplaintLink {
  readonly complaints: string[] = [];
  readonly corrections: string[] = [];
  async registerComplaint(orderRef: string): Promise<string> {
    this.complaints.push(orderRef);
    return `cmp-${orderRef}`;
  }
  async draftCorrection(orderRef: string): Promise<string> {
    this.corrections.push(orderRef);
    return `kor-${orderRef}`;
  }
}

function setup(opts: { link?: ComplaintLink } = {}) {
  const clock = new FakeClock(new Date(T0));
  const store = new InMemorySupportStore();
  const audit = new RecordingAudit();
  const inbox = new FakeInboxSink();
  const channels = new ChannelRegistry();
  const svc = new SupportService({ store, clock, audit, inbox, channels: { has: (c) => c === 'email' || c === 'sms' }, night: () => NIGHT, ...(opts.link ? { link: opts.link } : {}) });
  return { clock, store, audit, inbox, svc, channels };
}

const input = (over: Partial<Parameters<SupportService['openTicket']>[1]> = {}) => ({
  channel: 'email' as const,
  from: 'klient@lumera.example',
  subject: 'Reklamacja zamowienia',
  body: 'Towar jest uszkodzony, prosze o reklamacje.',
  externalId: 'msg-001@lumera.example',
  orderRef: 'ORD-100',
  ...over,
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof SupportError) return e.code;
    throw e;
  }
  return 'no_error';
}

describe('SupportService.openTicket', () => {
  it('ten sam externalId dwa razy daje jedno zgloszenie i jeden wpis audytu', async () => {
    const s = setup();
    const a = await s.svc.openTicket(HUMAN, input());
    const b = await s.svc.openTicket(HUMAN, input());
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.ticket.id).toBe(a.ticket.id);
    expect(s.store.tickets.size).toBe(1);
    expect(s.audit.entries.filter((e) => e.action === 'support.ticket.opened')).toHaveLength(1);
  });

  it('rownolegle dwa identyczne zgloszenia tez daja jedno', async () => {
    const s = setup();
    await Promise.all([s.svc.openTicket(HUMAN, input()), s.svc.openTicket(HUMAN, input())]);
    expect(s.store.tickets.size).toBe(1);
  });

  it('nadawca tylko jako skrot, tresc zapieczetowana, audyt bez tresci', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    expect(ticket.fromHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(ticket)).not.toContain('klient@lumera');
    expect(JSON.stringify(s.audit.entries)).not.toContain('klient@lumera');
    expect(JSON.stringify(s.audit.entries)).not.toContain('uszkodzony');
  });

  it('kanal spoza rejestru i niepoprawne dane sa odrzucane', async () => {
    const s = setup();
    expect(await code(s.svc.openTicket(HUMAN, input({ channel: 'chat' as 'email' })))).toBe('INVALID');
    const s2 = setup();
    const only = new SupportService({ store: s2.store, clock: s2.clock, audit: s2.audit, inbox: s2.inbox, channels: { has: (c) => c === 'sms' }, night: () => NIGHT });
    expect(await code(only.openTicket(HUMAN, input()))).toBe('UNKNOWN_CHANNEL');
    expect(await code(s.svc.openTicket(HUMAN, input({ externalId: 'zly id ze spacja' })))).toBe('INVALID');
    expect(await code(s.svc.openTicket(HUMAN, input({ body: '   ' })))).toBe('INVALID');
    expect(await code(s.svc.openTicket(HUMAN, input({ orderRef: "x'; drop" })))).toBe('INVALID');
  });

  it('SMS jest obslugiwany tym samym potokiem', async () => {
    const s = setup();
    const r = await s.svc.openTicket(HUMAN, input({ channel: 'sms', externalId: 'sms-1', subject: '' }));
    expect(r.ticket.channel).toBe('sms');
  });
});

describe('klasyfikacja i powiazanie z magazynem', () => {
  it('classifyText: reklamacja, zwrot, pytanie, pilne', () => {
    expect(classifyText('Towar uszkodzony').category).toBe('complaint');
    expect(classifyText('Chce zwrot').category).toBe('return');
    expect(classifyText('Kiedy dostawa?').category).toBe('question');
    expect(classifyText('Reklamacja, pilne').priority).toBe('urgent');
    expect(classifyText('Dziekuje').category).toBe('other');
  });

  it('reklamacja z orderRef: powiazanie z logistyka i SZKIC korekty, tylko raz', async () => {
    const link = new FakeLink();
    const s = setup({ link });
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    const c = await s.svc.classify(AGENT, ticket.id);
    expect(c).toMatchObject({ category: 'complaint', priority: 'high', complaintRef: 'cmp-ORD-100', correctionDraftRef: 'kor-ORD-100', status: 'open' });
    await s.svc.classify(AGENT, ticket.id);
    expect(link.complaints).toEqual(['ORD-100']);
    expect(link.corrections).toEqual(['ORD-100']);
  });

  it('klasyfikacja nie wywoluje powiazania bez orderRef ani dla innych kategorii', async () => {
    const link = new FakeLink();
    const s = setup({ link });
    const a = await s.svc.openTicket(HUMAN, input({ externalId: 'a', orderRef: undefined as unknown as string }));
    const b = await s.svc.openTicket(HUMAN, input({ externalId: 'b', subject: 'Pytanie', body: 'Kiedy dostawa?' }));
    await s.svc.classify(AGENT, a.ticket.id);
    await s.svc.classify(AGENT, b.ticket.id);
    expect(link.complaints).toEqual([]);
  });

  it('priorytet urgent skraca termin SLA', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input({ body: 'Reklamacja, pilne!' }));
    const c = await s.svc.classify(AGENT, ticket.id);
    expect(Date.parse(c.slaDueAt)).toBeLessThan(Date.parse(ticket.slaDueAt));
  });
});

describe('eskalacja i SLA', () => {
  it('po terminie SLA zgloszenie jest eskalowane raz, z pozycja w inboxie', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input({ externalId: 'sla-1' }));
    expect(await s.svc.escalateOverdue()).toBe(0);
    s.clock.advance(3 * 86_400_000);
    expect(await s.svc.escalateOverdue()).toBe(1);
    expect(await s.svc.escalateOverdue()).toBe(0);
    expect((await s.store.get(ticket.id))?.status).toBe('escalated');
    expect(s.inbox.items.filter((i) => i.type === 'support_escalation')).toHaveLength(1);
  });

  it('cisza nocna wstrzymuje SLA: termin nie wypada w nocy', async () => {
    const s = setup();
    s.clock.advance(11 * 3_600_000); // 20:00 w Warszawie
    const { ticket } = await s.svc.openTicket(HUMAN, input({ externalId: 'night-1', body: 'Reklamacja, pilne!' }));
    await s.svc.classify(AGENT, ticket.id);
    s.clock.advance(3_600_000);
    expect(await s.svc.escalateOverdue()).toBe(0);
  });

  it('powtorna eskalacja nie dubluje inboxu; zly kod powodu odrzucony; zamkniete nie eskaluje', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    await s.svc.escalate(AGENT, ticket.id, 'MANUAL');
    await s.svc.escalate(AGENT, ticket.id, 'MANUAL');
    expect(s.inbox.items).toHaveLength(1);
    expect(await code(s.svc.escalate(AGENT, ticket.id, 'zly powod'))).toBe('INVALID');
    await s.svc.resolve(HUMAN, ticket.id);
    expect(await code(s.svc.escalate(AGENT, ticket.id, 'MANUAL'))).toBe('ALREADY_RESOLVED');
  });
});

describe('wyjatki od standardu i odpowiedzi (Review Focus: nic poza zatwierdzeniem)', () => {
  it('propozycja wyjatku tworzy pending i pozycje approval, idempotentnie', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    const a = await s.svc.proposeException(AGENT, ticket.id, 'extended_return');
    const b = await s.svc.proposeException(AGENT, ticket.id, 'extended_return');
    expect(b.id).toBe(a.id);
    expect(a.status).toBe('pending');
    expect(s.inbox.items.filter((i) => i.type === 'intent.support.exception')).toHaveLength(1);
    expect(s.inbox.items[0]?.requiresContentPreview).toBe(true);
  });

  it('agent nie moze zatwierdzic wyjatku (FORBIDDEN), status zostaje pending', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    const ex = await s.svc.proposeException(AGENT, ticket.id, 'free_replacement');
    expect(await code(s.svc.decideException(AGENT, ex.id, 'approved'))).toBe('FORBIDDEN');
    expect(await code(s.svc.decideException({ kind: 'system', id: 'x' }, ex.id, 'approved'))).toBe('FORBIDDEN');
    expect(s.store.exceptions.get(ex.id)?.status).toBe('pending');
  });

  it('czlowiek zatwierdza raz; ponowna decyzja ALREADY_DECIDED', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    const ex = await s.svc.proposeException(AGENT, ticket.id, 'goodwill_gesture');
    const done = await s.svc.decideException(HUMAN, ex.id, 'approved');
    expect(done).toMatchObject({ status: 'approved', decidedBy: HUMAN.id });
    expect(await code(s.svc.decideException(HUMAN, ex.id, 'rejected'))).toBe('ALREADY_DECIDED');
    expect(await code(s.svc.decideException(HUMAN, 'nie-ma', 'approved'))).toBe('NOT_FOUND');
  });

  it('szkic odpowiedzi: draft w inboxie, agent nie zatwierdza, serwis nie ma metody wysylki', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    const d = await s.svc.draftReply(AGENT, ticket.id, 'Dzien dobry, przepraszamy za niedogodnosci.');
    expect(d.status).toBe('draft');
    expect(s.inbox.items.at(-1)).toMatchObject({ type: 'intent.support.reply', requiresContentPreview: true });
    expect(await code(s.svc.decideReply(AGENT, d.id, 'approved'))).toBe('FORBIDDEN');
    expect((await s.svc.decideReply(HUMAN, d.id, 'approved')).status).toBe('approved');
    const methods = Object.getOwnPropertyNames(SupportService.prototype);
    expect(methods.filter((m) => /send|dispatch|execute|refund|correct/i.test(m))).toEqual([]);
  });

  it('zamykanie zgloszenia tylko przez czlowieka', async () => {
    const s = setup();
    const { ticket } = await s.svc.openTicket(HUMAN, input());
    expect(await code(s.svc.resolve(AGENT, ticket.id))).toBe('FORBIDDEN');
    const r = await s.svc.resolve(HUMAN, ticket.id);
    expect(r).toMatchObject({ status: 'resolved', resolvedBy: HUMAN.id });
  });
});

describe('PgSupportStore (atrapa Queryable)', () => {
  it('insertIfAbsent: ON CONFLICT DO NOTHING i fallback SELECT dla duplikatu', async () => {
    const calls: string[] = [];
    const row = { id: 'i1', external_id: 'e', channel: 'email', from_hash: 'h', order_ref: null, category: 'other', priority: 'normal', status: 'open', sla_due_at: new Date(T0), escalated_reason: null, complaint_ref: null, correction_draft_ref: null, created_at: new Date(T0), updated_at: new Date(T0), resolved_by: null, resolved_at: null };
    const db = {
      async query(text: string) {
        calls.push(text);
        return { rows: text.includes('INSERT INTO support_tickets') ? [] : [row] };
      },
    };
    const store = new PgSupportStore(db);
    const r = await store.insertIfAbsent({ externalId: 'e', channel: 'email', fromHash: 'h', subject: Buffer.from('s'), body: Buffer.from('b'), orderRef: null, priority: 'normal', slaDueAt: new Date(T0).toISOString(), createdAt: new Date(T0).toISOString() });
    expect(r.created).toBe(false);
    expect(calls[0]).toMatch(/ON CONFLICT \(external_id\) DO NOTHING/);
    expect(r.ticket.slaDueAt).toBe(new Date(T0).toISOString());
  });

  it('decyzje tylko z pending/draft (warunek w SQL)', async () => {
    const calls: string[] = [];
    const db = { async query(text: string) { calls.push(text); return { rows: [] }; } };
    const store = new PgSupportStore(db);
    expect(await store.decideException('i', 'approved', 'u', new Date(T0).toISOString())).toBeNull();
    expect(await store.decideReplyDraft('i', 'approved')).toBeNull();
    expect(calls[0]).toMatch(/status = 'pending' RETURNING/);
    expect(calls[1]).toMatch(/status = 'draft' RETURNING/);
  });
});

describe('trasy /api/v1/support/*', () => {
  async function app(role: SupportIdentity['role'] | null, enabled = true) {
    const s = setup();
    const a = Fastify();
    registerSupportRoutes(a, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    await a.ready();
    return { a, s };
  }
  const payload = { channel: 'email', from: 'k@lumera.example', subject: 'Pytanie', body: 'Kiedy dostawa?', externalId: 'r-1' };

  it('brak uwierzytelnienia 401, viewer nie zapisuje 403, wylaczony modul 409', async () => {
    expect((await (await app(null)).a.inject({ method: 'POST', url: '/api/v1/support/tickets', payload })).statusCode).toBe(401);
    expect((await (await app('viewer')).a.inject({ method: 'POST', url: '/api/v1/support/tickets', payload })).statusCode).toBe(403);
    expect((await (await app('admin', false)).a.inject({ method: 'POST', url: '/api/v1/support/tickets', payload })).statusCode).toBe(409);
  });

  it('powtorne zgloszenie: 201 potem 200, ten sam bilet; lista i decyzja o wyjatku', async () => {
    const { a } = await app('approver');
    const r1 = await a.inject({ method: 'POST', url: '/api/v1/support/tickets', payload });
    const r2 = await a.inject({ method: 'POST', url: '/api/v1/support/tickets', payload });
    expect([r1.statusCode, r2.statusCode]).toEqual([201, 200]);
    const id = (r1.json() as { ticket: { id: string } }).ticket.id;
    expect((r2.json() as { ticket: { id: string } }).ticket.id).toBe(id);
    expect(((await a.inject({ method: 'GET', url: '/api/v1/support/tickets' })).json() as { items: unknown[] }).items).toHaveLength(1);
    const ex = await a.inject({ method: 'POST', url: `/api/v1/support/tickets/${id}/exceptions`, payload: { kind: 'extended_return' } });
    expect(ex.statusCode).toBe(202);
    const exId = (ex.json() as { exception: { id: string } }).exception.id;
    expect((await a.inject({ method: 'POST', url: `/api/v1/support/exceptions/${exId}/decide`, payload: { decision: 'maybe' } })).statusCode).toBe(400);
    expect((await a.inject({ method: 'POST', url: `/api/v1/support/exceptions/${exId}/decide`, payload: { decision: 'approved' } })).statusCode).toBe(200);
    expect((await a.inject({ method: 'POST', url: `/api/v1/support/exceptions/${exId}/decide`, payload: { decision: 'rejected' } })).statusCode).toBe(409);
  });
});

describe('wire', () => {
  it('domyslnie wylaczony, wlaczany SUPPORT_ENABLED=1', () => {
    const w = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(T0)), audit: new RecordingAudit(), inbox: new FakeInboxSink(), channels: { has: () => true }, night: () => NIGHT };
    expect(isSupportEnabled({})).toBe(false);
    expect(createSupport({ ...w, env: {} })).toBeUndefined();
    expect(createSupport({ ...w, env: { SUPPORT_ENABLED: '1' } })?.service).toBeInstanceOf(SupportService);
  });
});

describe('manifesty procesu i agentow', () => {
  const root = resolve(__dirname, '../../../..');
  const ALLOWED = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
  const proc = parse(readFileSync(resolve(root, 'processes/support-ticket.yaml'), 'utf8')) as { steps: Array<{ kind: string; agent?: string; intent_type?: string }> };

  it('proces ma dokladnie jeden krok approval i agentow z manifestami', () => {
    expect(proc.steps.filter((s) => s.kind === 'approval')).toHaveLength(1);
    expect(proc.steps.find((s) => s.kind === 'approval')?.intent_type).toBe('intent.support.exception');
    for (const agent of proc.steps.flatMap((s) => (s.agent ? [s.agent] : []))) {
      const m = parse(readFileSync(resolve(root, `agents/support/${agent}.yaml`), 'utf8')) as { name: string; max_autonomy: number; tools: string[] };
      expect(m.name).toBe(agent);
      expect(m.max_autonomy).toBeLessThanOrEqual(1);
      for (const t of m.tools) expect(ALLOWED).toContain(t);
    }
  });
});

describe('sealer', () => {
  it('utf8Sealer jest odwracalny', () => {
    expect(utf8Sealer.open(utf8Sealer.seal('zażółć gęślą jaźń'))).toBe('zażółć gęślą jaźń');
  });
});
