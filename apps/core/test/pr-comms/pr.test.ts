import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { DomainError, type Actor } from '../../src/w53-common/errors.js';
import { PrService } from '../../src/pr-comms/service.js';
import { InMemoryPrStore } from '../../src/pr-comms/store.js';
import { registerPrRoutes } from '../../src/pr-comms/routes.js';
import { createPr, isPrEnabled } from '../../src/pr-comms/wire.js';
import { PR_PUBLISH_INTENT } from '../../src/pr-comms/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005301' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryPrStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new PrService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}

const draft = (s: ReturnType<typeof setup>, kind: 'press_release' | 'crisis_holding' = 'press_release', title = 'Nowa linia uslug Lumera') => s.svc.draftStatement({ kind, title, body: 'Lumera oglasza nowa linie uslug dla klientow.' }, AGENT);

describe('PR: komunikaty', () => {
  it('agent tworzy tylko szkic; duplikat (rodzaj+tytul) nie tworzy drugiego', async () => {
    const s = setup();
    const a = await draft(s);
    expect(a.statement.status).toBe('draft');
    expect(a.statement.urgent).toBe(false);
    const b = await draft(s);
    expect(b.created).toBe(false);
    expect(b.statement.id).toBe(a.statement.id);
    expect(s.store.statements.size).toBe(1);
  });

  it('pusty tytul lub tresc, zly rodzaj: INVALID', async () => {
    const s = setup();
    await expect(s.svc.draftStatement({ kind: 'press_release', title: '  ', body: 'x' }, AGENT)).rejects.toBeInstanceOf(DomainError);
    await expect(s.svc.draftStatement({ kind: 'press_release', title: 'x', body: '' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftStatement({ kind: 'bogus' as never, title: 'x', body: 'y' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftStatement({ kind: 'press_release', title: 'x'.repeat(201), body: 'y' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('kryzysowy jest pilny, zgloszenie to tylko pozycja inboxu (intent.pr.publish), bez publikacji', async () => {
    const s = setup();
    const { statement } = await draft(s, 'crisis_holding', 'Awaria uslugi');
    expect(statement.urgent).toBe(true);
    const { intentId } = await s.svc.submitForApproval(statement.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ intentId, type: PR_PUBLISH_INTENT, requiresContentPreview: true });
    expect((await s.store.getStatement(statement.id))?.status).toBe('pending_approval');
    await expect(s.svc.submitForApproval(statement.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(s.inbox.items).toHaveLength(1);
  });

  it('agent nie zatwierdza ani nie publikuje: FORBIDDEN', async () => {
    const s = setup();
    const { statement } = await draft(s);
    await s.svc.submitForApproval(statement.id, AGENT);
    await expect(s.svc.decide(statement.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markPublished(statement.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.getStatement(statement.id))?.status).toBe('pending_approval');
  });

  it('autor szkicu nie zatwierdza wlasnego komunikatu (cztery oczy)', async () => {
    const s = setup();
    const { statement } = await s.svc.draftStatement({ kind: 'press_release', title: 'T', body: 'B' }, AUTHOR);
    await s.svc.submitForApproval(statement.id, AUTHOR);
    await expect(s.svc.decide(statement.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decide(statement.id, true, BOSS)).status).toBe('approved');
  });

  it('publikacja tylko po zatwierdzeniu, raz; odrzucony nie do publikacji; ten sam tytul po odrzuceniu mozna zalozyc ponownie', async () => {
    const s = setup();
    const { statement } = await draft(s);
    await expect(s.svc.markPublished(statement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.submitForApproval(statement.id, AGENT);
    await expect(s.svc.decide(statement.id, true, BOSS)).resolves.toMatchObject({ decidedBy: BOSS.id });
    await expect(s.svc.decide(statement.id, false, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    const pub = await s.svc.markPublished(statement.id, BOSS);
    expect(pub.status).toBe('published');
    expect(pub.publishedAt).toBe('2026-12-06T10:00:00.000Z');
    await expect(s.svc.markPublished(statement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });

    const r = await draft(s, 'press_release', 'Inny');
    await s.svc.submitForApproval(r.statement.id, AGENT);
    await s.svc.decide(r.statement.id, false, BOSS);
    await expect(s.svc.markPublished(r.statement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await draft(s, 'press_release', 'Inny')).created).toBe(true);
  });

  it('nieznany komunikat: NOT_FOUND', async () => {
    const s = setup();
    await expect(s.svc.submitForApproval('nie-ma', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('PR: monitoring mediow', () => {
  it('wzmianka idempotentna po externalId; sygnal kryzysowy po progu negatywnych w oknie', async () => {
    const s = setup();
    for (const i of [1, 2]) await s.svc.recordMention({ externalId: `m${i}`, source: 'Portal', headline: 'Krytyka', sentiment: 'negative' }, AGENT);
    expect((await s.svc.recordMention({ externalId: 'm1', source: 'Portal', headline: 'Krytyka', sentiment: 'negative' }, AGENT)).created).toBe(false);
    expect(await s.svc.crisisSignal(24, 3)).toEqual({ negative: 2, crisis: false });
    await s.svc.recordMention({ externalId: 'm3', source: 'Portal', headline: 'Krytyka', sentiment: 'negative' }, AGENT);
    await s.svc.recordMention({ externalId: 'm4', source: 'Portal', headline: 'Pochwala', sentiment: 'positive' }, AGENT);
    expect(await s.svc.crisisSignal(24, 3)).toEqual({ negative: 3, crisis: true });
    s.clock.advance(48 * 3_600_000);
    expect((await s.svc.crisisSignal(24, 3)).negative).toBe(0);
  });

  it('bledne wejscie: INVALID', async () => {
    const s = setup();
    await expect(s.svc.recordMention({ externalId: '', source: 's', headline: 'h', sentiment: 'negative' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordMention({ externalId: 'a', source: 's', headline: 'h', sentiment: 'zly' as never }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.crisisSignal(0, 3)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('PR: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isPrEnabled({})).toBe(false);
    expect(isPrEnabled({ PR_ENABLED: '1' })).toBe(true);
    const s = setup();
    expect(createPr({ db: { query: async () => ({ rows: [] }) }, clock: s.clock, env: {}, inbox: s.inbox, audit: s.audit })).toBeUndefined();
    expect(createPr({ db: { query: async () => ({ rows: [] }) }, clock: s.clock, env: { PR_ENABLED: '1' }, inbox: s.inbox, audit: s.audit })?.service).toBeInstanceOf(PrService);
  });

  it('trasy: bez uwierzytelnienia 401, viewer nie pisze (403), wylaczony modul 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: PrService) => {
      const app = Fastify();
      registerPrRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { kind: 'press_release', title: 'T', body: 'B' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/pr/statements', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/pr/statements', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/pr/statements' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/pr/statements' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/pr/statements', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/pr/statements', payload: { kind: 'press_release' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/pr/statements/decide', payload: { statementId: 'x' } })).statusCode).toBe(404);
    const off = await mk(undefined);
    expect((await off.inject({ method: 'GET', url: '/api/v1/pr/statements' })).statusCode).toBe(409);
  });

  it('proces: jeden krok approval na intent.pr.publish; agenci tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/press-release.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: PR_PUBLISH_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    for (const f of ['pr-drafter', 'media-monitor']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/pr-comms/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
