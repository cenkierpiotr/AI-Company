import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { RecordingAudit } from '../p2p/helpers.js';
import { InMemoryQueueRepo } from '../../src/queues/repo.js';
import { DeptQueueService } from '../../src/queues/service.js';
import { EscalationService, InMemoryEscalationRepo, StoreDelegationSource, type DelegationSource } from '../../src/queues/escalation.js';
import { TimerEngine } from '../../src/time/timers.js';
import type { Delegation } from '../../src/org/delegation.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';

const off: NightModeSettings = { enabled: false, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const MIN = 60_000;
const MBOX = randomUUID();
const ADMIN = randomUUID();
const P1 = randomUUID();
const P2 = randomUUID();
const DEPUTY = randomUUID();

function setup(active: Set<string> = new Set([P1, P2, DEPUTY]), dels: Delegation[] = []) {
  const clock = new FakeClock(new Date('2026-12-01T09:00:00Z'));
  const audit = new RecordingAudit();
  const queues = new InMemoryQueueRepo();
  const timers = new TimerEngine(clock, () => off);
  const svc = new DeptQueueService({ repo: queues, clock, timers, night: () => off, audit });
  const repo = new InMemoryEscalationRepo(queues);
  const sent: { personId: string; level: number }[] = [];
  const delegations: DelegationSource = new StoreDelegationSource({ listLive: async () => dels });
  const mk = () =>
    new EscalationService({
      repo,
      queues,
      directory: { isActive: async (id) => active.has(id) },
      delegations,
      notifier: { notify: async (n) => void sent.push({ personId: n.personId, level: n.level }) },
      clock,
      night: () => off,
      audit,
    });
  return { clock, audit, queues, svc, repo, sent, mk, esc: mk() };
}

async function breachedItem(t: ReturnType<typeof setup>) {
  const q = await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
  if (typeof q === 'string') throw new Error('queue');
  const taskId = randomUUID();
  const it = await t.svc.enqueue({ kind: 'system', id: ADMIN }, { mailboxId: MBOX, kind: 'x', priority: 'urgent', taskId });
  if (typeof it === 'string') throw new Error('item');
  t.clock.advance(31 * MIN);
  await t.svc.tick();
  return { q, it, taskId };
}

const chain = [
  { level: 1, personId: P1, raci: 'R' as const, afterMinutes: 0 },
  { level: 2, personId: P2, raci: 'A' as const, afterMinutes: 60 },
];

describe('eskalacje SLA', () => {
  it('dokladnie jedna eskalacja na poziom i wpis audytu z id zadania', async () => {
    const t = setup();
    const { q, it, taskId } = await breachedItem(t);
    expect(await t.esc.setChain(ADMIN, q.id, chain)).toBe('ok');
    expect(await t.esc.tick()).toBe(1);
    expect(await t.esc.tick()).toBe(0);
    t.clock.advance(61 * MIN);
    expect(await t.esc.tick()).toBe(1);
    expect(await t.esc.tick()).toBe(0);
    const rows = await t.repo.list(it.id);
    expect(rows.map((r) => r.level)).toEqual([1, 2]);
    const au = t.audit.entries.filter((e) => e.action === 'queue.escalated');
    expect(au).toHaveLength(2);
    expect(au[0]?.meta).toMatchObject({ task_id: taskId, target_id: P1, level: 1, raci: 'R', reason_code: 'sla_exceeded' });
    expect(t.sent).toEqual([
      { personId: P1, level: 1 },
      { personId: P2, level: 2 },
    ]);
  });
  it('bez naruszenia SLA brak eskalacji', async () => {
    const t = setup();
    const q = await t.svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
    if (typeof q === 'string') throw new Error('queue');
    await t.svc.enqueue({ kind: 'system', id: ADMIN }, { mailboxId: MBOX, kind: 'x', priority: 'urgent' });
    await t.esc.setChain(ADMIN, q.id, chain);
    expect(await t.esc.tick()).toBe(0);
  });
  it('walidacja lancucha', async () => {
    const t = setup();
    const { q } = await breachedItem(t);
    expect(await t.esc.setChain(ADMIN, q.id, [chain[0]!, chain[0]!])).toBe('invalid');
    expect(await t.esc.setChain(ADMIN, randomUUID(), chain)).toBe('unknown_queue');
  });
});

describe('delegacje i nieaktywni', () => {
  const del = (over: Partial<Delegation> = {}): Delegation => ({
    id: randomUUID(),
    fromPersonId: P1,
    toPersonId: DEPUTY,
    scope: 'all',
    validFrom: new Date('2026-12-01T00:00:00Z'),
    validTo: new Date('2026-12-02T00:00:00Z'),
    reasonCode: 'vacation',
    reasonRef: null,
    createdBy: ADMIN,
    revokedAt: null,
    ...over,
  });
  it('eskalacja idzie do zastepcy z autorem i podstawa w audycie', async () => {
    const d = del();
    const t = setup(undefined, [d]);
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, [chain[0]!]);
    await t.esc.tick();
    const [row] = await t.repo.list(it.id);
    expect(row).toMatchObject({ personId: DEPUTY, delegationId: d.id, fromPersonId: P1, delegatedBy: ADMIN });
    const e = t.audit.entries.find((x) => x.action === 'queue.escalated');
    expect(e?.meta).toMatchObject({ target_id: DEPUTY, delegation_id: d.id, delegated_by: ADMIN, delegated_from: P1 });
  });
  it('delegacja wygasla lub cofnieta jest ignorowana', async () => {
    const t = setup(undefined, [del({ revokedAt: new Date('2026-12-01T08:00:00Z') }), del({ validTo: new Date('2026-12-01T09:00:00Z') })]);
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, [chain[0]!]);
    await t.esc.tick();
    expect((await t.repo.list(it.id))[0]?.personId).toBe(P1);
  });
  it('nieaktywny bez zastepcy: poziom pominiety, nastepny dziala', async () => {
    const t = setup(new Set([P2]));
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, chain);
    t.clock.advance(61 * MIN);
    await t.esc.tick();
    expect((await t.repo.list(it.id)).map((r) => r.level)).toEqual([2]);
  });
  it('nieaktywny zastepca jest pomijany, wraca do osoby', async () => {
    const t = setup(new Set([P1]), [del()]);
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, [chain[0]!]);
    await t.esc.tick();
    expect((await t.repo.list(it.id))[0]?.personId).toBe(P1);
  });
});

describe('restart workera', () => {
  it('nowa instancja na tym samym repo nie duplikuje eskalacji ani powiadomien', async () => {
    const t = setup();
    const { q } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, chain);
    await t.esc.tick();
    const after = t.mk();
    expect(await after.tick()).toBe(0);
    expect(t.audit.entries.filter((e) => e.action === 'queue.escalated')).toHaveLength(1);
    expect(t.sent).toHaveLength(1);
  });
  it('powiadomienie zalegle przed restartem jest wyslane po restarcie, raz', async () => {
    const t = setup();
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, [chain[0]!]);
    await t.repo.tryInsert({ itemId: it.id, level: 1, personId: P1, raci: 'R', delegationId: null, fromPersonId: null, delegatedBy: null, escalatedAt: t.clock.now(), notifiedAt: null });
    const after = t.mk();
    expect(await after.tick()).toBe(0);
    expect(t.sent).toEqual([{ personId: P1, level: 1 }]);
    await after.tick();
    expect(t.sent).toHaveLength(1);
  });
  it('pozycja zamknieta w miedzyczasie nie budzi nikogo', async () => {
    const t = setup();
    const { q, it } = await breachedItem(t);
    await t.esc.setChain(ADMIN, q.id, [chain[0]!]);
    await t.repo.tryInsert({ itemId: it.id, level: 1, personId: P1, raci: 'R', delegationId: null, fromPersonId: null, delegatedBy: null, escalatedAt: t.clock.now(), notifiedAt: null });
    await t.queues.close(it.id, 'done');
    await t.esc.flushNotifications();
    expect(t.sent).toHaveLength(0);
  });
});
