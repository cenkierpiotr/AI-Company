import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { RecordingAudit } from '../p2p/helpers.js';
import { InMemoryQueueRepo } from '../../src/queues/repo.js';
import { DeptQueueService } from '../../src/queues/service.js';
import { registerQueueRoutes } from '../../src/queues/routes.js';
import { computeDueAt } from '../../src/queues/sla.js';
import { TimerEngine } from '../../src/time/timers.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';

const off: NightModeSettings = { enabled: false, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const on: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const MIN = 60_000;
const MBOX = randomUUID();
const ADMIN = randomUUID();
const PERSON = randomUUID();
const SYS = { kind: 'system' as const, id: ADMIN };

function setup(night: NightModeSettings = off, start = '2026-12-01T09:00:00Z') {
  const clock = new FakeClock(new Date(start));
  const audit = new RecordingAudit();
  const repo = new InMemoryQueueRepo(new Set([PERSON]));
  const timers = new TimerEngine(clock, () => night);
  const svc = new DeptQueueService({ repo, clock, timers, night: () => night, audit });
  return { clock, audit, repo, timers, svc };
}

describe('kolejki dzialowe: przydzial do skrzynki', () => {
  it('zadanie trafia do kolejki wlasciwej skrzynki', async () => {
    const t = setup();
    const q1 = await t.svc.createQueue(ADMIN, { name: 'Ksiegowosc', mailboxId: MBOX, sla: {} });
    const q2 = await t.svc.createQueue(ADMIN, { name: 'Kadry', mailboxId: randomUUID(), sla: {} });
    if (typeof q1 === 'string' || typeof q2 === 'string') throw new Error('queue');
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'invoice.review', priority: 'high' });
    if (typeof it === 'string') throw new Error('item');
    expect(it.queueId).toBe(q1.id);
    expect((await t.repo.listItems(q1.id)).map((i) => i.id)).toEqual([it.id]);
    expect(await t.repo.listItems(q2.id)).toEqual([]);
  });
  it('brak kolejki dla skrzynki', async () => {
    const t = setup();
    expect(await t.svc.enqueue(SYS, { mailboxId: randomUUID(), kind: 'x', priority: 'low' })).toBe('no_queue_for_mailbox');
  });
  it('jedna aktywna kolejka na skrzynke', async () => {
    const t = setup();
    await t.svc.createQueue(ADMIN, { name: 'A', mailboxId: MBOX, sla: {} });
    expect(await t.svc.createQueue(ADMIN, { name: 'B', mailboxId: MBOX, sla: {} })).toBe('mailbox_taken');
  });
});

describe('SLA i naruszenia', () => {
  it('termin z priorytetu', () => {
    expect(computeDueAt(new Date('2026-12-01T09:00:00Z'), 60, off).toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });
  it('naruszenie SLA tworzy wpis audytu z id zadania, tylko raz', async () => {
    const t = setup();
    await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
    const taskId = randomUUID();
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'invoice.review', priority: 'urgent', taskId });
    if (typeof it === 'string') throw new Error('item');
    t.clock.advance(29 * MIN);
    expect(await t.svc.tick()).toBe(0);
    t.clock.advance(2 * MIN);
    expect(await t.svc.tick()).toBe(1);
    const br = t.audit.entries.filter((e) => e.action === 'queue.sla_breached');
    expect(br).toHaveLength(1);
    expect(br[0]?.meta?.['task_id']).toBe(taskId);
    expect(br[0]?.meta?.['subject_id']).toBe(it.id);
    t.clock.advance(60 * MIN);
    expect(await t.svc.tick()).toBe(0);
    expect(t.audit.entries.filter((e) => e.action === 'queue.sla_breached')).toHaveLength(1);
    expect((await t.repo.getItem(it.id))?.slaBreachedAt).not.toBeNull();
  });
  it('zamkniecie przed terminem: brak naruszenia', async () => {
    const t = setup();
    await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'x', priority: 'urgent' });
    if (typeof it === 'string') throw new Error('item');
    expect(await t.svc.complete(ADMIN, it.id, 'done')).toBe(true);
    t.clock.advance(120 * MIN);
    expect(await t.svc.tick()).toBe(0);
    expect(t.audit.entries.some((e) => e.action === 'queue.sla_breached')).toBe(false);
  });
  it('cisza nocna wstrzymuje SLA', async () => {
    // 18:00 Warsaw, SLA 120 min: 60 min do 19:00, reszta po 06:55, termin 07:55 lokalnie (06:55Z)
    const t = setup(on, '2026-12-01T17:00:00Z');
    await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { high: 120 } });
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'x', priority: 'high' });
    if (typeof it === 'string') throw new Error('item');
    expect(it.dueAt.toISOString()).toBe('2026-12-02T06:55:00.000Z');
    t.clock.set(new Date('2026-12-01T20:00:00Z'));
    expect(await t.svc.tick()).toBe(0);
    t.clock.set(new Date('2026-12-02T07:00:00Z'));
    expect(await t.svc.tick()).toBe(1);
  });
  it('rehydrate po restarcie odtwarza timery, sweep lapie przeterminowane', async () => {
    const t = setup();
    await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'x', priority: 'urgent' });
    if (typeof it === 'string') throw new Error('item');
    const fresh = new DeptQueueService({
      repo: t.repo,
      clock: t.clock,
      timers: new TimerEngine(t.clock, () => off),
      night: () => off,
      audit: t.audit,
    });
    expect(await fresh.rehydrate()).toBe(1);
    t.clock.advance(31 * MIN);
    expect(await fresh.tick()).toBe(1);
  });
});

describe('zmiana przydzialu', () => {
  it('widoczna w repo i w audycie, odrzuca nieznana osobe i zamkniete', async () => {
    const t = setup();
    await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: {} });
    const taskId = randomUUID();
    const it = await t.svc.enqueue(SYS, { mailboxId: MBOX, kind: 'x', priority: 'normal', taskId });
    if (typeof it === 'string') throw new Error('item');
    expect(await t.svc.assign(ADMIN, it.id, randomUUID())).toBe('unknown_person');
    expect(await t.svc.assign(ADMIN, randomUUID(), PERSON)).toBe('unknown_item');
    const r = await t.svc.assign(ADMIN, it.id, PERSON);
    expect(typeof r).toBe('object');
    expect((await t.repo.getItem(it.id))?.assigneePersonId).toBe(PERSON);
    const a = t.audit.entries.find((e) => e.action === 'queue.item_assigned');
    expect(a?.meta).toMatchObject({ task_id: taskId, subject_id: it.id, target_id: PERSON });
    expect(a?.actor.id).toBe(ADMIN);
    await t.svc.complete(ADMIN, it.id, 'cancelled');
    expect(await t.svc.assign(ADMIN, it.id, null)).toBe('closed');
  });
});

describe('API kolejek', () => {
  function api(role: 'admin' | 'approver' | null = 'admin') {
    const t = setup();
    const app = Fastify();
    registerQueueRoutes(app, {
      service: t.svc,
      repo: t.repo,
      authenticate: async () => (role ? { id: ADMIN, role } : undefined),
    });
    return { app, t };
  }
  it('dodanie zadania i zmiana przydzialu widoczne w API i audycie', async () => {
    const { app, t } = api();
    const c = await app.inject({ method: 'POST', url: '/api/v1/dept-queues', payload: { name: 'Ksiegowosc', mailbox_id: MBOX, sla_minutes: { urgent: 30 } } });
    expect(c.statusCode).toBe(201);
    const qid = c.json().id as string;
    const taskId = randomUUID();
    const add = await app.inject({ method: 'POST', url: '/api/v1/dept-queues/items', payload: { mailbox_id: MBOX, kind: 'invoice.review', priority: 'urgent', task_id: taskId } });
    expect(add.statusCode).toBe(201);
    const itemId = add.json().id as string;
    const list = await app.inject({ method: 'GET', url: `/api/v1/dept-queues/${qid}/items` });
    expect(list.json().items.map((i: { id: string }) => i.id)).toEqual([itemId]);
    const as = await app.inject({ method: 'POST', url: `/api/v1/dept-queues/items/${itemId}/assign`, payload: { person_id: PERSON } });
    expect(as.statusCode).toBe(200);
    expect(as.json().assignee_person_id).toBe(PERSON);
    const one = await app.inject({ method: 'GET', url: `/api/v1/dept-queues/items/${itemId}` });
    expect(one.json().assignments).toHaveLength(1);
    expect(t.audit.entries.map((e) => e.action)).toEqual(['queue.created', 'queue.item_added', 'queue.item_assigned']);
  });
  it('walidacja, brak kolejki, uprawnienia', async () => {
    const { app } = api();
    expect((await app.inject({ method: 'POST', url: '/api/v1/dept-queues', payload: { name: '' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/dept-queues/items', payload: { mailbox_id: randomUUID(), kind: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/dept-queues/items/zly/assign', payload: { person_id: null } })).statusCode).toBe(404);
    const ap = api('approver');
    expect((await ap.app.inject({ method: 'GET', url: '/api/v1/dept-queues' })).statusCode).toBe(200);
    expect((await ap.app.inject({ method: 'POST', url: '/api/v1/dept-queues', payload: { name: 'x', mailbox_id: MBOX } })).statusCode).toBe(403);
    const none = api(null);
    expect((await none.app.inject({ method: 'GET', url: '/api/v1/dept-queues' })).statusCode).toBe(401);
  });
});
