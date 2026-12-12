import { RegexPiiDetector } from '@acos/guardrails';
import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../../src/auth/tokens.js';
import { InMemoryEventStore, registerEventsRoute } from '../../src/api/events.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const PESEL = '44051401359';

const checks = { postgres: async () => {}, nats: async () => {} };

async function setup() {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  await secrets.set(AUDIT_KEY_NAME, Buffer.alloc(32, 3));
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const tokens = new TokenService({ secrets, clock });
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const store = new InMemoryEventStore();
  const inbox = new FakeInboxSink();
  const piiWrites: Array<{ subjectId: string; field: string; value: string; id: string }> = [];
  const pii = {
    async write(subjectId: string, field: string, value: string) {
      const id = randomUUID();
      piiWrites.push({ subjectId, field, value, id });
      return { id };
    },
  };
  const app = buildApp({
    checks,
    register: (a) =>
      registerEventsRoute(a, {
        authenticate: bearerAuthenticator(tokens),
        killSwitch,
        store,
        pii,
        detector: new RegexPiiDetector(),
        secrets,
        clock,
        audit,
        inbox,
      }),
  });
  const human = await tokens.sign({ person_id: 'p-1', role: 'admin' }, 600);
  const viewer = await tokens.sign({ person_id: 'p-2', role: 'viewer' }, 600);
  const service = await tokens.sign({ agent_id: 'a-1' }, 600);
  return { app, store, inbox, audit, piiWrites, killSwitch, human, viewer, service };
}

const envelope = (over: Record<string, unknown> = {}) => ({
  id: `urn:uuid:${randomUUID()}`,
  instance: 'acme',
  spec_version: '1.0',
  schema_version: '1.0.0',
  type: 'crm.lead.created',
  source: 'webhook:stripe',
  actor: { kind: 'system', id: 'ingest' },
  intent_id: `urn:uuid:${randomUUID()}`,
  causation_depth: 0,
  correlation_id: `urn:uuid:${randomUUID()}`,
  causation_id: `urn:uuid:${randomUUID()}`,
  idempotency_key: 'key-1',
  ts: '2026-11-30T09:59:00.000Z',
  taint: { level: 'trusted', sources: [] },
  payload: { note: 'bez danych osobowych' },
  ...over,
});

const post = (s: Awaited<ReturnType<typeof setup>>, body: unknown, headers: Record<string, string> = {}) =>
  s.app.inject({
    method: 'POST',
    url: '/api/v1/events',
    headers: { authorization: `Bearer ${s.human}`, 'idempotency-key': (body as { idempotency_key?: string }).idempotency_key ?? 'key-1', ...headers },
    payload: body as object,
  });

describe('POST /api/v1/events', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });

  // Audyt M6-T01, F-01: ingest nie moze byc kanalem prania taintu ani podszywania sie pod zdarzenia systemowe.
  describe('audyt F-01: pranie taintu i typy zarezerwowane', () => {
    const asService = (s2: Awaited<ReturnType<typeof setup>>) => ({ authorization: `Bearer ${s2.service}` });

    it('token serwisowy nie moze deklarowac zrodla system: ani agent:', async () => {
      for (const source of ['system:policy', 'agent:a-2']) {
        const r = await post(s, envelope({ source, idempotency_key: `k-${source}` }), asService(s));
        expect(r.statusCode).toBe(403);
      }
      expect(s.store.events).toHaveLength(0);
    });

    it('token serwisowy nie moze deklarowac taint.sources spoza untrusted', async () => {
      const r = await post(s, envelope({ taint: { level: 'trusted', sources: ['human:p-9'] } }), asService(s));
      expect(r.statusCode).toBe(403);
    });

    it('token serwisowy nie moze podawac actor.kind human', async () => {
      const r = await post(s, envelope({ actor: { kind: 'human', id: 'p-9' } }), asService(s));
      expect(r.statusCode).toBe(403);
    });

    it('typy zarezerwowane sa odrzucone dla kazdego aktora', async () => {
      for (const type of ['approval.decided', 'internal.message', 'task.step']) {
        const r = await post(s, envelope({ type, idempotency_key: `k-${type}` }));
        expect(r.statusCode, type).toBe(400);
      }
      expect(s.store.events).toHaveLength(0);
    });

    it('token serwisowy ze zrodlem zewnetrznym nadal dziala i dostaje taint untrusted', async () => {
      const r = await post(s, envelope(), asService(s));
      expect(r.statusCode).toBe(202);
      expect(s.store.events[0]?.taint).toBe('untrusted');
    });
  });

  it('brak tokenu daje 401 z Actionable Error', async () => {
    const r = await s.app.inject({ method: 'POST', url: '/api/v1/events', headers: { 'idempotency-key': 'k' }, payload: envelope() });
    expect(r.statusCode).toBe(401);
    expect(r.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(r.json().fix_hint).toBeTruthy();
  });

  it('rola viewer daje 403', async () => {
    const r = await post(s, envelope(), { authorization: `Bearer ${s.viewer}` });
    expect(r.statusCode).toBe(403);
  });

  it('brak nagłówka Idempotency-Key daje 400', async () => {
    const r = await s.app.inject({ method: 'POST', url: '/api/v1/events', headers: { authorization: `Bearer ${s.human}` }, payload: envelope() });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('nagłówek różny od idempotency_key koperty daje 400', async () => {
    const r = await post(s, envelope(), { 'idempotency-key': 'inny' });
    expect(r.statusCode).toBe(400);
  });

  it('niepoprawna koperta daje 400 z field_errors', async () => {
    const r = await post(s, { ...envelope(), type: '' });
    expect(r.statusCode).toBe(400);
    expect(r.json().field_errors.length).toBeGreaterThan(0);
  });

  it('akceptuje kopertę i zapisuje zdarzenie oraz outbox w jednym kroku', async () => {
    const env = envelope();
    const r = await post(s, env);
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ event_id: env.id, status: 'accepted' });
    expect(s.store.events).toHaveLength(1);
    expect(s.store.outbox).toHaveLength(1);
    expect(s.store.outbox[0]?.subject).toBe('evt.crm.lead_created');
    expect(s.audit.entries.some((e) => e.action === 'event.received')).toBe(true);
  });

  it('ten sam Idempotency-Key i ładunek daje ten sam wynik bez duplikatu', async () => {
    const env = envelope();
    const a = await post(s, env);
    const b = await post(s, env);
    expect(b.statusCode).toBe(202);
    expect(b.json().event_id).toBe(a.json().event_id);
    expect(s.store.events).toHaveLength(1);
    expect(s.store.outbox).toHaveLength(1);
  });

  it('ten sam klucz z innym ładunkiem daje 409', async () => {
    await post(s, envelope());
    const r = await post(s, envelope({ payload: { note: 'inny' } }));
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('nadaje taint untrusted dla źródła zewnętrznego niezależnie od deklaracji', async () => {
    await post(s, envelope());
    expect(s.store.events[0]?.taint).toBe('untrusted');
    expect((s.store.outbox[0]?.envelope['taint'] as { level: string }).level).toBe('untrusted');
  });

  it('token serwisowy nie może deklarować źródła human:', async () => {
    const r = await post(s, envelope({ source: 'human:jan' }), { authorization: `Bearer ${s.service}` });
    expect(r.statusCode).toBe(403);
  });

  it('odrzuca kopertę aktora agent (agenci publikują przez intencje)', async () => {
    const r = await post(s, envelope({ actor: { kind: 'agent', id: 'x' } }));
    expect(r.statusCode).toBe(400);
  });

  it('PESEL w ładunku trafia do pii_vault, a w kopercie zostaje pii_ref', async () => {
    const r = await post(s, envelope({ payload: { contact: { note: `klient ${PESEL}` } } }), { 'x-subject-id': randomUUID() });
    expect(r.statusCode).toBe(202);
    expect(s.piiWrites).toHaveLength(1);
    expect(s.piiWrites[0]?.value).toContain(PESEL);
    expect(s.piiWrites[0]?.field).toBe('payload.contact.note');
    const stored = JSON.stringify([s.store.events, s.store.outbox, s.audit.entries]);
    expect(stored).not.toContain(PESEL);
    expect(stored).toContain(s.piiWrites[0]?.id);
  });

  it('bez X-Subject-Id nadaje nowy subject_id', async () => {
    await post(s, envelope({ payload: { n: PESEL } }));
    expect(s.store.events[0]?.subjectId).toMatch(/^[0-9a-f-]{36}$/);
    expect(s.piiWrites[0]?.subjectId).toBe(s.store.events[0]?.subjectId);
  });

  it('PII w polach koperty poza payloadem jest odrzucane', async () => {
    const r = await post(s, envelope({ source: `webhook:${PESEL}` }));
    expect(r.statusCode).toBe(400);
    expect(JSON.stringify(r.json())).not.toContain(PESEL);
  });

  it('causation_depth 6 daje 422 DEPTH_EXCEEDED i pozycję inboxu', async () => {
    const r = await post(s, envelope({ causation_depth: 6 }));
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'DEPTH_EXCEEDED' });
    expect(s.inbox.items).toHaveLength(1);
    expect(s.store.events).toHaveLength(0);
  });

  it('F-15: klucz idempotencji ma zakres per aktor (ten sam klucz u innego aktora to osobne zdarzenie)', async () => {
    const a = await post(s, envelope({ idempotency_key: 'shared' }));
    const b = await post(s, envelope({ idempotency_key: 'shared', payload: { note: 'inny' } }), { authorization: `Bearer ${s.service}` });
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(202);
    expect(s.store.events).toHaveLength(2);
    expect(s.store.events[0]?.idempotencyKey).not.toBe(s.store.events[1]?.idempotencyKey);
    // Ten sam aktor nadal dostaje konflikt przy innym ladunku.
    const c = await post(s, envelope({ idempotency_key: 'shared', payload: { note: 'trzeci' } }));
    expect(c.statusCode).toBe(409);
  });

  it('F-15: causation_depth liczony serwerowo (deklaracja 0 nie obniza glebokosci rodzica)', async () => {
    const root = envelope({ idempotency_key: 'r0', causation_depth: 0 });
    await post(s, root);
    expect(s.store.events[0]?.causationDepth).toBe(0);
    const child = envelope({ idempotency_key: 'r1', causation_depth: 0, causation_id: root.id });
    await post(s, child);
    expect(s.store.events[1]?.causationDepth).toBe(1);
    expect((s.store.outbox[1]?.envelope as { causation_depth: number }).causation_depth).toBe(1);
  });

  it('F-29: nieznany causation_id nie resetuje zadeklarowanej glebokosci', async () => {
    const unknown = envelope({ idempotency_key: 'o1', causation_depth: 4, causation_id: `urn:uuid:${randomUUID()}` });
    expect((await post(s, unknown)).statusCode).toBe(202);
    expect(s.store.events[0]?.causationDepth).toBe(4);
    const over = envelope({ idempotency_key: 'o2', causation_depth: 6, causation_id: `urn:uuid:${randomUUID()}` });
    expect((await post(s, over)).statusCode).toBe(422);
  });

  it('F-15: lancuch przekraczajacy limit mimo zadeklarowanej glebokosci 0 daje DEPTH_EXCEEDED', async () => {
    let prev = envelope({ idempotency_key: 'c0' });
    await post(s, prev);
    for (let i = 1; i <= 5; i++) {
      prev = envelope({ idempotency_key: `c${i}`, causation_id: prev.id });
      expect((await post(s, prev)).statusCode).toBe(202);
    }
    const over = await post(s, envelope({ idempotency_key: 'c6', causation_id: prev.id }));
    expect(over.statusCode).toBe(422);
    expect(over.json()).toMatchObject({ code: 'DEPTH_EXCEEDED' });
  });

  it('kill-switch dla agenta blokuje token serwisowy', async () => {
    await s.killSwitch.engage({ scope: 'agent', targetId: 'a-1' }, { kind: 'human', id: 'p-1' }, 'test');
    const r = await post(s, envelope(), { authorization: `Bearer ${s.service}` });
    expect(r.statusCode).toBe(403);
  });
});
