import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { GroupService } from '../../src/group/service.js';
import { InMemoryGroupStore } from '../../src/group/store.js';
import { registerGroupRoutes } from '../../src/group/routes.js';
import { createGroup, isGroupEnabled } from '../../src/group/wire.js';
import { GROUP_SETTLE_INTENT } from '../../src/group/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005305' };

async function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryGroupStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new GroupService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  await svc.addEntity({ code: 'LUMERA-HOLD', name: 'Lumera Holding', ownershipPct: 100 }, AGENT);
  await svc.addEntity({ code: 'LUMERA-PL', name: 'Lumera Polska', parentCode: 'LUMERA-HOLD', ownershipPct: 100 }, AGENT);
  await svc.addEntity({ code: 'LUMERA-LAB', name: 'Lumera Lab', parentCode: 'LUMERA-PL', ownershipPct: 60 }, AGENT);
  return { clock, store, inbox, audit, svc };
}
const settle = (s: Awaited<ReturnType<typeof setup>>, actor: Actor = AGENT, docRef = 'FV-001') => s.svc.draftSettlement({ fromCode: 'LUMERA-PL', toCode: 'LUMERA-LAB', docRef, description: 'Refaktura uslug wspolnych.' }, actor);

describe('Group: spolki', () => {
  it('drzewo odzwierciedla strukture; kod idempotentny', async () => {
    const s = await setup();
    const t = await s.svc.tree();
    expect(t).toHaveLength(1);
    expect(t[0]?.children[0]?.children[0]?.entity.code).toBe('LUMERA-LAB');
    const dup = await s.svc.addEntity({ code: 'LUMERA-PL', name: 'Inna', ownershipPct: 1 }, AGENT);
    expect(dup.created).toBe(false);
    expect(s.store.entities.size).toBe(3);
  });
  it('bledne wejscie: zly kod, udzial poza 0-100, brak nadrzednej, nadrzedna = sama', async () => {
    const s = await setup();
    await expect(s.svc.addEntity({ code: 'x', name: 'N', ownershipPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEntity({ code: 'AB-1', name: 'N', ownershipPct: 101 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEntity({ code: 'AB-1', name: 'N', ownershipPct: 50.5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEntity({ code: 'AB-1', name: 'N', parentCode: 'BRAK', ownershipPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.addEntity({ code: 'AB-1', name: 'N', parentCode: 'AB-1', ownershipPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addEntity({ code: 'AB-1', name: ' ', ownershipPct: 5 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('Group: rozliczenia wewnatrzgrupowe (szkice)', () => {
  it('agent tworzy tylko szkic; duplikat nie tworzy drugiego', async () => {
    const s = await setup();
    const a = await settle(s);
    expect(a.settlement.status).toBe('draft');
    expect((await settle(s)).created).toBe(false);
    expect(s.store.settlements.items.size).toBe(1);
    expect((await settle(s, AGENT, 'FV-002')).created).toBe(true);
  });
  it('te same spolki, nieznana spolka, pusty dokument: bledy', async () => {
    const s = await setup();
    await expect(s.svc.draftSettlement({ fromCode: 'LUMERA-PL', toCode: 'LUMERA-PL', docRef: 'x', description: 'y' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftSettlement({ fromCode: 'LUMERA-PL', toCode: 'NIE-MA', docRef: 'x', description: 'y' }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.svc.draftSettlement({ fromCode: 'LUMERA-PL', toCode: 'LUMERA-LAB', docRef: '', description: 'y' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie = pozycja inboxu intent.group.settle; agent nie zatwierdza ani nie rozlicza', async () => {
    const s = await setup();
    const { settlement } = await settle(s);
    await s.svc.submitForApproval(settlement.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: GROUP_SETTLE_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitForApproval(settlement.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decide(settlement.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markSettled(settlement.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('autor nie zatwierdza wlasnego; rozliczenie raz i tylko po zatwierdzeniu; odrzucone mozna zalozyc ponownie', async () => {
    const s = await setup();
    const { settlement } = await settle(s, AUTHOR);
    await expect(s.svc.markSettled(settlement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.submitForApproval(settlement.id, AUTHOR);
    await expect(s.svc.decide(settlement.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.decide(settlement.id, true, BOSS);
    expect((await s.svc.markSettled(settlement.id, BOSS)).status).toBe('done');
    await expect(s.svc.markSettled(settlement.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });

    const r = await settle(s, AGENT, 'FV-009');
    await s.svc.submitForApproval(r.settlement.id, AGENT);
    await s.svc.decide(r.settlement.id, false, BOSS);
    expect((await settle(s, AGENT, 'FV-009')).created).toBe(true);
    await expect(s.svc.decide('nie-ma', true, BOSS)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('Group: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', async () => {
    expect(isGroupEnabled({})).toBe(false);
    const s = await setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createGroup({ ...w, env: {} })).toBeUndefined();
    expect(createGroup({ ...w, env: { GROUP_ENABLED: '1' } })?.service).toBeInstanceOf(GroupService);
  });
  it('trasy: 401, viewer nie pisze, compliance 403, wylaczony 409, admin dziala', async () => {
    const s = await setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: GroupService) => {
      const app = Fastify();
      registerGroupRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { fromCode: 'LUMERA-PL', toCode: 'LUMERA-LAB', docRef: 'FV-7', description: 'Opis' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/settlements', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/settlements', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/group/tree' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/group/tree' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/settlements', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/settlements', payload: { fromCode: 'LUMERA-PL', toCode: 'LUMERA-PL', docRef: 'x', description: 'y' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/entities', payload: { code: 'NOWA-1', name: 'Nowa', ownershipPct: 100 } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/group/settlements/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/group/tree' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.group.settle; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/group-settlement.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([GROUP_SETTLE_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['group-settlement-drafter', 'group-structure-reader']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/group/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
