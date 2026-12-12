import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakePortalReadPort } from '../../src/portals/ports.js';
import { registerPortalsRoutes } from '../../src/portals/routes.js';
import { PortalsService } from '../../src/portals/service.js';
import { InMemoryPortalsStore, PgPortalsStore } from '../../src/portals/store.js';
import { PORTALS_DRAFT_REVIEW_INTENT, PortalsError, type Actor } from '../../src/portals/types.js';
import { createPortals, isPortalsEnabled } from '../../src/portals/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const BOSS: Actor = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000095501' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-07T09:00:00Z'));
  const store = new InMemoryPortalsStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const read = new FakePortalReadPort();
  let n = 0;
  const svc = new PortalsService({ clock, store, inbox, audit, read, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, read, svc };
}
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof PortalsError ? e.code : 'OTHER';
  }
};

describe('konta portali', () => {
  it('idempotentne po ref, konflikt na (rodzaj, podmiot), walidacja', async () => {
    const s = setup();
    const a = await s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'client', subjectRef: 'KLI-LUMERA-1' });
    const b = await s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'client', subjectRef: 'KLI-LUMERA-1' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(await code(s.svc.createAccount(AGENT, { ref: 'PK-2', kind: 'client', subjectRef: 'KLI-LUMERA-1' }))).toBe('CONFLICT');
    expect(await code(s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'supplier', subjectRef: 'KLI-LUMERA-1' }))).toBe('CONFLICT');
    expect(await code(s.svc.createAccount(AGENT, { ref: 'zly ref', kind: 'client', subjectRef: 'X' }))).toBe('INVALID');
    expect(await code(s.svc.createAccount(AGENT, { ref: 'PK-3', kind: 'admin' as never, subjectRef: 'X' }))).toBe('INVALID');
  });
  it('zawieszenie konta tylko przez czlowieka; zawieszone nie widzi danych ani nie tworzy draftow', async () => {
    const s = setup();
    const { account } = await s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'supplier', subjectRef: 'DOS-1' });
    expect(await code(s.svc.setAccountStatus(AGENT, account.id, 'suspended'))).toBe('FORBIDDEN');
    expect((await s.svc.setAccountStatus(BOSS, account.id, 'suspended')).status).toBe('suspended');
    expect(await code(s.svc.view(AGENT, account.id))).toBe('CONFLICT');
    expect(await code(s.svc.createDraft(AGENT, { ref: 'D-1', accountId: account.id, draftKind: 'message', topicCode: 'T1' }))).toBe('CONFLICT');
    expect((await s.svc.setAccountStatus(BOSS, account.id, 'active')).status).toBe('active');
    expect(await code(s.svc.setAccountStatus(BOSS, 'nie-ma', 'active'))).toBe('NOT_FOUND');
  });
});

describe('odczyt', () => {
  it('migawka tylko dla swojego podmiotu, kazdy odczyt w dzienniku dostepu', async () => {
    const s = setup();
    s.read.set('client', 'KLI-1', [{ ref: 'ZAM-1', status: 'w realizacji' }]);
    s.read.set('client', 'KLI-2', [{ ref: 'ZAM-9', status: 'wyslane' }]);
    const { account } = await s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'client', subjectRef: 'KLI-1' });
    const v = await s.svc.view(BOSS, account.id);
    expect(v.items).toEqual([{ ref: 'ZAM-1', status: 'w realizacji' }]);
    const log = await s.store.listAccess(account.id);
    expect(log).toHaveLength(1);
    expect(log[0]?.viewKind).toBe('orders');
    expect(await code(s.svc.view(BOSS, 'nie-ma'))).toBe('NOT_FOUND');
  });
  it('widok zalezy od rodzaju portalu; limit pozycji', async () => {
    const s = setup();
    s.read.set('candidate', 'KAN-1', Array.from({ length: 150 }, (_, i) => ({ ref: `R${i}`, status: 'ok' })));
    const { account } = await s.svc.createAccount(AGENT, { ref: 'PK-C', kind: 'candidate', subjectRef: 'KAN-1' });
    expect((await s.svc.view(BOSS, account.id)).items).toHaveLength(100);
    expect((await s.store.listAccess(account.id))[0]?.viewKind).toBe('application_status');
  });
});

describe('drafty', () => {
  async function acc(s: ReturnType<typeof setup>) {
    return (await s.svc.createAccount(AGENT, { ref: 'PK-1', kind: 'client', subjectRef: 'KLI-1' })).account;
  }
  it('draft idempotentny po ref, konflikt przy innych danych, walidacja', async () => {
    const s = setup();
    const a = await acc(s);
    const d1 = await s.svc.createDraft(AGENT, { ref: 'D-1', accountId: a.id, draftKind: 'message', topicCode: 'T1' });
    const d2 = await s.svc.createDraft(AGENT, { ref: 'D-1', accountId: a.id, draftKind: 'message', topicCode: 'T1' });
    expect(d1.draft.status).toBe('draft');
    expect(d2.created).toBe(false);
    expect(await code(s.svc.createDraft(AGENT, { ref: 'D-1', accountId: a.id, draftKind: 'message', topicCode: 'T2' }))).toBe('CONFLICT');
    expect(await code(s.svc.createDraft(AGENT, { ref: 'D-2', accountId: a.id, draftKind: 'spam' as never, topicCode: 'T1' }))).toBe('INVALID');
    expect(await code(s.svc.createDraft(AGENT, { ref: 'D-2', accountId: 'nie-ma', draftKind: 'message', topicCode: 'T1' }))).toBe('NOT_FOUND');
  });
  it('oddanie do przegladu: jedna pozycja inboxa, powtorka nie dubluje, nic nie jest publikowane', async () => {
    const s = setup();
    const a = await acc(s);
    const { draft } = await s.svc.createDraft(AGENT, { ref: 'D-1', accountId: a.id, draftKind: 'status_note', topicCode: 'T1', noteRef: 'N-1' });
    const r1 = await s.svc.markReadyForReview(AGENT, draft.id);
    const r2 = await s.svc.markReadyForReview(AGENT, draft.id);
    expect(r1.draft.status).toBe('ready_for_review');
    expect(r2.intentId).toBeNull();
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]?.type).toBe(PORTALS_DRAFT_REVIEW_INTENT);
    expect(JSON.stringify(s.inbox.items[0]?.payload)).not.toMatch(/published/);
  });
  it('odrzucenie tylko przez czlowieka, idempotentne; odrzuconego nie oddasz do przegladu', async () => {
    const s = setup();
    const a = await acc(s);
    const { draft } = await s.svc.createDraft(AGENT, { ref: 'D-1', accountId: a.id, draftKind: 'message', topicCode: 'T1' });
    expect(await code(s.svc.discardDraft(AGENT, draft.id))).toBe('FORBIDDEN');
    const d = await s.svc.discardDraft(BOSS, draft.id);
    expect(d.status).toBe('discarded');
    expect(d.reviewedBy).toBe(BOSS.id);
    expect((await s.svc.discardDraft(BOSS, draft.id)).status).toBe('discarded');
    expect(await code(s.svc.markReadyForReview(AGENT, draft.id))).toBe('CONFLICT');
    expect(await code(s.svc.markReadyForReview(AGENT, 'nie-ma'))).toBe('NOT_FOUND');
    expect(await s.svc.listDrafts(a.id)).toHaveLength(1);
  });
});

describe('trasy, wire, magazyn, procesy', () => {
  it('trasy: 401, 403, 409 gdy wylaczony, 200, 400; brak tras publikacji', async () => {
    const s = setup();
    const mk = async (service: PortalsService | undefined, role: 'admin' | 'viewer' | null) => {
      const app = Fastify();
      registerPortalsRoutes(app, { service, authenticate: async () => (role ? { id: BOSS.id, role } : undefined) });
      await app.ready();
      return app;
    };
    const url = '/api/v1/portals/accounts';
    const body = { ref: 'PK-1', kind: 'client', subjectRef: 'KLI-1' };
    expect((await (await mk(s.svc, null)).inject({ method: 'POST', url, payload: body })).statusCode).toBe(401);
    expect((await (await mk(s.svc, 'viewer')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(403);
    expect((await (await mk(undefined, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(409);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: body })).statusCode).toBe(200);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url, payload: { ref: '!', kind: 'client', subjectRef: 'X' } })).statusCode).toBe(400);
    expect((await (await mk(s.svc, 'admin')).inject({ method: 'POST', url: '/api/v1/portals/publish', payload: {} })).statusCode).toBe(404);
  });
  it('wire: domyslnie wylaczony', () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit, read: s.read };
    expect(isPortalsEnabled({})).toBe(false);
    expect(createPortals({ ...base, env: {} })).toBeUndefined();
    expect(createPortals({ ...base, env: { PORTALS_ENABLED: '1' } })?.service).toBeInstanceOf(PortalsService);
  });
  it('PgPortalsStore: idempotentny insert zwraca istniejacy wiersz (atrapa Queryable)', async () => {
    const row = { id: 'x', ref: 'PK-1', kind: 'client', subject_ref: 'K', status: 'active', created_at: new Date('2026-12-07T09:00:00Z') };
    const calls: string[] = [];
    const db = {
      query: async (sql: string) => {
        calls.push(sql);
        return { rows: sql.startsWith('INSERT') ? [] : [row] };
      },
    };
    const r = await new PgPortalsStore(db as never).insertAccount({ id: 'n', ref: 'PK-1', kind: 'client', subjectRef: 'K', status: 'active', createdAt: '2026-12-07T09:00:00.000Z' });
    expect(r.created).toBe(false);
    expect(r.account.id).toBe('x');
    expect(calls[0]).toMatch(/ON CONFLICT/);
  });
  it('proces i agent: jeden krok approval, narzedzia z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/portals-draft-review.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([PORTALS_DRAFT_REVIEW_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/portals/portals-assistant.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
