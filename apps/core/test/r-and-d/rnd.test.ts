import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { RndService } from '../../src/r-and-d/service.js';
import { InMemoryRndStore } from '../../src/r-and-d/store.js';
import { registerRndRoutes } from '../../src/r-and-d/routes.js';
import { createRnd, isRndEnabled } from '../../src/r-and-d/wire.js';
import { RND_PATENT_FILING_INTENT } from '../../src/r-and-d/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005321' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryRndStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new RndService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
type S = ReturnType<typeof setup>;
const project = (s: S) => s.svc.registerProject({ code: 'LUM-OPT-1', title: 'Optyka adaptacyjna Lumera' }, AGENT);
const draft = async (s: S, title = 'Uklad soczewek adaptacyjnych') => {
  const { project: p } = await project(s);
  return s.svc.draftFiling({ projectId: p.id, title, abstract: 'Opis rozwiazania technicznego firmy Lumera.' }, AGENT);
};

describe('B+R: projekty', () => {
  it('rejestr idempotentny po kodzie; pusty kod INVALID', async () => {
    const s = setup();
    const a = await project(s);
    const b = await project(s);
    expect(b.created).toBe(false);
    expect(b.project.id).toBe(a.project.id);
    expect(await s.svc.listProjects()).toHaveLength(1);
    await expect(s.svc.registerProject({ code: ' ', title: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('B+R: zgloszenia patentowe', () => {
  it('agent tworzy tylko szkic; duplikat nie tworzy drugiego; nieznany projekt NOT_FOUND', async () => {
    const s = setup();
    const a = await draft(s);
    expect(a.filing.status).toBe('draft');
    const b = await draft(s);
    expect(b.created).toBe(false);
    expect(b.filing.id).toBe(a.filing.id);
    expect(s.store.filings.items.size).toBe(1);
    await expect(s.svc.draftFiling({ projectId: 'nie-ma', title: 'x', abstract: 'y' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.draftFiling({ projectId: a.filing.projectId, title: ' ', abstract: 'y' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie to tylko pozycja inboxu intent.rnd.patent_filing; agent nie decyduje ani nie sklada', async () => {
    const s = setup();
    const { filing } = await draft(s);
    await s.svc.submitForApproval(filing.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: RND_PATENT_FILING_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitForApproval(filing.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decide(filing.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markFiled(filing.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('self-approval zabroniony; zlozenie raz i tylko po zatwierdzeniu', async () => {
    const s = setup();
    const { project: p } = await project(s);
    const { filing } = await s.svc.draftFiling({ projectId: p.id, title: 'T', abstract: 'B' }, AUTHOR);
    await expect(s.svc.markFiled(filing.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.submitForApproval(filing.id, AUTHOR);
    await expect(s.svc.decide(filing.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decide(filing.id, true, BOSS)).status).toBe('approved');
    const done = await s.svc.markFiled(filing.id, BOSS);
    expect(done.doneAt).toBe('2026-12-06T10:00:00.000Z');
    await expect(s.svc.markFiled(filing.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('odrzucony nie do zlozenia; ten sam tytul mozna zalozyc ponownie', async () => {
    const s = setup();
    const { filing } = await draft(s);
    await s.svc.submitForApproval(filing.id, AGENT);
    await s.svc.decide(filing.id, false, BOSS);
    await expect(s.svc.markFiled(filing.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await draft(s)).created).toBe(true);
  });
});

describe('B+R: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isRndEnabled({})).toBe(false);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createRnd({ ...w, env: {} })).toBeUndefined();
    expect(createRnd({ ...w, env: { RND_ENABLED: '1' } })?.service).toBeInstanceOf(RndService);
  });
  it('trasy: 401, viewer nie pisze, wylaczony 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: RndService) => {
      const app = Fastify();
      registerRndRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { code: 'LUM-1', title: 'T' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/rnd/projects', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/rnd/projects', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/rnd/projects' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/rnd/projects', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/rnd/filings', payload: { title: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/rnd/filings/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/rnd/projects' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.rnd.patent_filing; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/rd-patent-filing.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([RND_PATENT_FILING_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['rd-patent-drafter', 'rd-project-keeper']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/r-and-d/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
