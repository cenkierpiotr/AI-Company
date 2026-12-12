import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { IrService } from '../../src/investor-relations/service.js';
import { InMemoryIrStore } from '../../src/investor-relations/store.js';
import { registerIrRoutes } from '../../src/investor-relations/routes.js';
import { createIr, isIrEnabled } from '../../src/investor-relations/wire.js';
import { IR_PUBLISH_INTENT } from '../../src/investor-relations/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005303' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryIrStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new IrService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const draft = (s: ReturnType<typeof setup>, title = 'Wyniki kwartalne Lumera') => s.svc.draftAnnouncement({ title, body: 'Lumera przedstawia wyniki kwartalne.' }, AGENT);

describe('IR: komunikaty', () => {
  it('agent tworzy tylko szkic; duplikat tytulu nie tworzy drugiego', async () => {
    const s = setup();
    const a = await draft(s);
    expect(a.announcement.status).toBe('draft');
    const b = await draft(s);
    expect(b.created).toBe(false);
    expect(b.announcement.id).toBe(a.announcement.id);
    expect(s.store.announcements.items.size).toBe(1);
  });
  it('pusty tytul lub tresc: INVALID', async () => {
    const s = setup();
    await expect(s.svc.draftAnnouncement({ title: ' ', body: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftAnnouncement({ title: 'x', body: '' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie to tylko pozycja inboxu intent.ir.publish; agent nie zatwierdza ani nie publikuje', async () => {
    const s = setup();
    const { announcement } = await draft(s);
    await s.svc.submitForApproval(announcement.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: IR_PUBLISH_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitForApproval(announcement.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decide(announcement.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markPublished(announcement.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.inbox.items).toHaveLength(1);
  });
  it('autor nie zatwierdza wlasnego; publikacja raz i tylko po zatwierdzeniu', async () => {
    const s = setup();
    const { announcement } = await s.svc.draftAnnouncement({ title: 'T', body: 'B' }, AUTHOR);
    await expect(s.svc.markPublished(announcement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.submitForApproval(announcement.id, AUTHOR);
    await expect(s.svc.decide(announcement.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decide(announcement.id, true, BOSS)).status).toBe('approved');
    await expect(s.svc.decide(announcement.id, false, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    const pub = await s.svc.markPublished(announcement.id, BOSS);
    expect(pub.doneAt).toBe('2026-12-06T10:00:00.000Z');
    await expect(s.svc.markPublished(announcement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('odrzucony nie do publikacji, ten sam tytul mozna zalozyc ponownie; nieznany: NOT_FOUND', async () => {
    const s = setup();
    const { announcement } = await draft(s);
    await s.svc.submitForApproval(announcement.id, AGENT);
    await s.svc.decide(announcement.id, false, BOSS);
    await expect(s.svc.markPublished(announcement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await draft(s)).created).toBe(true);
    await expect(s.svc.submitForApproval('nie-ma', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('IR: kalendarz raportow', () => {
  it('idempotencja po (rodzaj, okres); zla data i rodzaj: INVALID', async () => {
    const s = setup();
    const a = await s.svc.addCalendarEntry({ kind: 'quarterly', period: '2026-Q4', dueDate: '2027-02-15' }, AGENT);
    expect((await s.svc.addCalendarEntry({ kind: 'quarterly', period: '2026-Q4', dueDate: '2027-02-15' }, AGENT)).entry.id).toBe(a.entry.id);
    await expect(s.svc.addCalendarEntry({ kind: 'quarterly', period: 'x', dueDate: '2026-02-31' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCalendarEntry({ kind: 'zly' as never, period: 'x', dueDate: '2026-12-31' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addCalendarEntry({ kind: 'annual', period: '', dueDate: '2026-12-31' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('upcoming: okno od dzis wlacznie, posortowane; zle okno INVALID', async () => {
    const s = setup();
    await s.svc.addCalendarEntry({ kind: 'annual', period: '2026', dueDate: '2027-03-31' }, AGENT);
    await s.svc.addCalendarEntry({ kind: 'current', period: 'ESPI-1', dueDate: '2026-12-06' }, AGENT);
    await s.svc.addCalendarEntry({ kind: 'current', period: 'ESPI-0', dueDate: '2026-12-05' }, AGENT);
    await s.svc.addCalendarEntry({ kind: 'half_year', period: '2026-H2', dueDate: '2026-12-20' }, AGENT);
    expect((await s.svc.upcoming(30)).map((e) => e.period)).toEqual(['ESPI-1', '2026-H2']);
    await expect(s.svc.upcoming(-1)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('IR: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isIrEnabled({})).toBe(false);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createIr({ ...w, env: {} })).toBeUndefined();
    expect(createIr({ ...w, env: { INVESTOR_RELATIONS_ENABLED: '1' } })?.service).toBeInstanceOf(IrService);
  });
  it('trasy: 401, viewer nie pisze, compliance bez dostepu, wylaczony 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: IrService) => {
      const app = Fastify();
      registerIrRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { title: 'T', body: 'B' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/ir/announcements', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/ir/announcements', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/ir/announcements' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/ir/announcements' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/ir/announcements', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/ir/announcements', payload: { title: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/ir/announcements/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/ir/calendar/upcoming' })).statusCode).toBe(200);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/ir/announcements' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.ir.publish; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/investor-relations.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([IR_PUBLISH_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['ir-drafter', 'ir-calendar-keeper']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/investor-relations/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
