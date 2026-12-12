import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { KmService } from '../../src/knowledge-mgmt/service.js';
import { InMemoryKmStore } from '../../src/knowledge-mgmt/store.js';
import { registerKmRoutes } from '../../src/knowledge-mgmt/routes.js';
import { createKm, isKmEnabled } from '../../src/knowledge-mgmt/wire.js';
import { KM_PUBLISH_INTENT } from '../../src/knowledge-mgmt/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005309' };
const OWNER = '00000000-0000-4000-8000-0000000000b1';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryKmStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new KmService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const art = (s: ReturnType<typeof setup>, slug = 'onboarding-lumera', actor: Actor = AGENT, reviewDue = '2027-06-01') => s.svc.draftArticle({ slug, title: 'Wdrozenie nowej osoby', body: 'Kroki wdrozenia w Lumera.', ownerRef: OWNER, reviewDue }, actor);
async function publish(s: ReturnType<typeof setup>, slug: string, reviewDue?: string) {
  const { article } = await art(s, slug, AGENT, reviewDue);
  await s.svc.submitForApproval(article.id, AGENT);
  await s.svc.decide(article.id, true, BOSS);
  return s.svc.markPublished(article.id, BOSS);
}

describe('KM: artykuly', () => {
  it('agent tworzy tylko szkic; duplikat sluga nie tworzy drugiego', async () => {
    const s = setup();
    const a = await art(s);
    expect(a.article.status).toBe('draft');
    expect((await art(s)).created).toBe(false);
    expect(s.store.articles.items.size).toBe(1);
  });
  it('bledne wejscie: slug, data, przeszlosc, wlasciciel, tytul', async () => {
    const s = setup();
    await expect(art(s, 'Zly Slug')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(art(s, 'ok', AGENT, '2026-13-01')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(art(s, 'ok', AGENT, '2026-12-05')).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftArticle({ slug: 'ok', title: 'T', body: 'B', ownerRef: '', reviewDue: '2027-01-01' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftArticle({ slug: 'ok', title: ' ', body: 'B', ownerRef: OWNER, reviewDue: '2027-01-01' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie = inbox intent.km.publish; agent nie zatwierdza ani nie publikuje', async () => {
    const s = setup();
    const { article } = await art(s);
    await s.svc.submitForApproval(article.id, AGENT);
    expect(s.inbox.items[0]).toMatchObject({ type: KM_PUBLISH_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitForApproval(article.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decide(article.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markPublished(article.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.inbox.items).toHaveLength(1);
  });
  it('autor nie zatwierdza wlasnego; odrzucony nie do publikacji, slug do ponownego uzycia', async () => {
    const s = setup();
    const { article } = await art(s, 'a-1', AUTHOR);
    await s.svc.submitForApproval(article.id, AUTHOR);
    await expect(s.svc.decide(article.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.decide(article.id, false, BOSS);
    await expect(s.svc.markPublished(article.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await art(s, 'a-1', AUTHOR)).created).toBe(true);
    await expect(s.svc.decide('nie-ma', true, BOSS)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('stale: tylko opublikowane z minionym terminem przegladu', async () => {
    const s = setup();
    await publish(s, 'stary', '2026-12-10');
    await publish(s, 'nowy', '2027-12-10');
    await art(s, 'szkic', AGENT, '2026-12-07');
    expect(await s.svc.stale()).toHaveLength(0);
    s.clock.advance(30 * 86_400_000);
    expect((await s.svc.stale()).map((a) => a.slug)).toEqual(['stary']);
  });
});

describe('KM: pytania', () => {
  it('idempotencja pytania; odpowiedz tylko opublikowanym artykulem, raz', async () => {
    const s = setup();
    const q = await s.svc.askQuestion('Jak wdrozyc nowa osobe?', AGENT);
    expect((await s.svc.askQuestion('Jak wdrozyc nowa osobe?', AGENT)).created).toBe(false);
    await art(s, 'szkic-1');
    await expect(s.svc.answerQuestion(q.question.id, 'szkic-1', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.answerQuestion(q.question.id, 'brak', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await publish(s, 'onboarding');
    const a = await s.svc.answerQuestion(q.question.id, 'onboarding', AGENT);
    expect(a).toMatchObject({ status: 'answered', articleSlug: 'onboarding' });
    await expect(s.svc.answerQuestion(q.question.id, 'onboarding', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.answerQuestion('nie-ma', 'onboarding', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await s.svc.listQuestions('open')).toHaveLength(0);
  });
  it('puste pytanie: INVALID', async () => {
    await expect(setup().svc.askQuestion('  ', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('KM: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isKmEnabled({})).toBe(false);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createKm({ ...w, env: {} })).toBeUndefined();
    expect(createKm({ ...w, env: { KNOWLEDGE_MGMT_ENABLED: '1' } })?.service).toBeInstanceOf(KmService);
    expect(createKm({ ...w, env: { KM_ENABLED: '1' } })?.service).toBeInstanceOf(KmService);
  });
  it('trasy: 401, viewer nie pisze, compliance 403, wylaczony 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: KmService) => {
      const app = Fastify();
      registerKmRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { slug: 'onb', title: 'T', body: 'B', ownerRef: OWNER, reviewDue: '2027-01-01' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/km/articles', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/km/articles', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/km/articles/stale' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/km/articles' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/km/articles', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/km/articles', payload: { slug: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/km/articles/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/km/articles' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.km.publish; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/knowledge-publish.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([KM_PUBLISH_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['km-drafter', 'km-librarian']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/knowledge-mgmt/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
