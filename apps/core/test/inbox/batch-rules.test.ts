import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BATCH_LIMIT,
  FORCE_SINGLE_RATE,
  InMemoryBatchRuleStore,
  InMemoryInboxStore,
  approveBatch,
  editFreeRateByProcess,
  proposeBatch,
  type BatchRule,
} from '../../src/inbox/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const t = Date.parse('2026-11-30T10:00:00Z');
const clock = { now: () => new Date(t), nowMs: () => t };
const ADMIN = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' as const };
const APPROVER = { id: '22222222-2222-4222-8222-222222222222', role: 'approver' as const };
const TYPE = 'intent.procurement.order';

const RULE: Omit<BatchRule, 'id'> = { intentType: TYPE, maxAmountMinor: 100_000, whitelist: ['acme'], createdBy: ADMIN.id };

async function seed(
  store: InMemoryInboxStore,
  o: { type?: string; taint?: 'trusted' | 'internal' | 'untrusted'; amount?: number; vendor?: string } = {},
): Promise<string> {
  await store.enqueue({
    intentId: randomUUID(),
    agentId: 'agent-1',
    type: o.type ?? TYPE,
    requiresContentPreview: false,
    taint: o.taint ?? 'trusted',
    payload: { amount_minor: o.amount ?? 5_000, vendor: o.vendor ?? 'acme' },
  });
  const rows = store.snapshot();
  return rows[rows.length - 1]!.id;
}

async function setup() {
  const store = new InMemoryInboxStore(clock);
  const rules = new InMemoryBatchRuleStore();
  await rules.create(ADMIN, RULE);
  return { store, rules };
}

describe('reguly batcha (deterministyczne)', () => {
  it('tylko admin tworzy reguly', async () => {
    const rules = new InMemoryBatchRuleStore();
    await expect(rules.create(APPROVER, RULE)).rejects.toThrow(/admin/);
    await expect(rules.create(ADMIN, RULE)).resolves.toMatchObject({ intentType: TYPE });
  });

  it('pozycja z jakimkolwiek taintem (internal, untrusted) nigdy nie wchodzi do paczki', async () => {
    const { store, rules } = await setup();
    const ok = await seed(store);
    const internal = await seed(store, { taint: 'internal' });
    const untrusted = await seed(store, { taint: 'untrusted' });
    const p = await proposeBatch({ store, rules, rng: () => 1 }, TYPE);
    expect(p.batch.map((b) => b.approvalId)).toEqual([ok]);
    expect(p.exceptions.find((e) => e.approvalId === internal)?.reason).toBe('taint');
    expect(p.exceptions.find((e) => e.approvalId === untrusted)?.reason).toBe('taint');
  });

  it('kwota powyzej progu, brak kwoty, dostawca spoza bialej listy, brak reguly: wyjatki z powodem', async () => {
    const { store, rules } = await setup();
    const over = await seed(store, { amount: 100_001 });
    const edge = await seed(store, { amount: 100_000 });
    const vendor = await seed(store, { vendor: 'evil' });
    const p = await proposeBatch({ store, rules, rng: () => 1 }, TYPE);
    expect(p.batch.map((b) => b.approvalId)).toEqual([edge]);
    expect(p.exceptions.find((e) => e.approvalId === over)?.reason).toBe('amount');
    expect(p.exceptions.find((e) => e.approvalId === vendor)?.reason).toBe('vendor');
    const none = await proposeBatch({ store, rules, rng: () => 1 }, 'intent.other.type');
    expect(none.batch).toEqual([]);
  });

  it('inna klasa (typ) nie miesza sie z paczka', async () => {
    const { store, rules } = await setup();
    await seed(store, { type: 'intent.crm.send_email' });
    const a = await seed(store);
    const p = await proposeBatch({ store, rules, rng: () => 1 }, TYPE);
    expect(p.batch.map((b) => b.approvalId)).toEqual([a]);
  });

  it('limit paczki; nadmiar trafia do wyjatkow (batch_limit)', async () => {
    const { store, rules } = await setup();
    for (let i = 0; i < BATCH_LIMIT + 3; i += 1) await seed(store);
    const p = await proposeBatch({ store, rules, rng: () => 1 }, TYPE);
    expect(p.batch).toHaveLength(BATCH_LIMIT);
    expect(p.exceptions.filter((e) => e.reason === 'batch_limit')).toHaveLength(3);
  });

  it('5 procent pozycji losowo wymusza zatwierdzenie pojedyncze (R6)', async () => {
    const { store, rules } = await setup();
    const a = await seed(store);
    const b = await seed(store);
    const draws = [FORCE_SINGLE_RATE - 0.001, FORCE_SINGLE_RATE];
    const p = await proposeBatch({ store, rules, rng: () => draws.shift()! }, TYPE);
    expect(FORCE_SINGLE_RATE).toBe(0.05);
    expect(p.exceptions).toHaveLength(1);
    expect(p.exceptions[0]!.reason).toBe('random_single');
    expect(p.batch).toHaveLength(1);
    expect(new Set([p.exceptions[0]!.approvalId, p.batch[0]!.approvalId])).toEqual(new Set([a, b]));
  });
});

describe('zatwierdzenie paczki', () => {
  it('jeden wpis audytu i jedna decyzja na pozycje', async () => {
    const { store, rules } = await setup();
    const ids = [await seed(store), await seed(store), await seed(store)];
    const audit = new FakeAuditSink();
    const res = await approveBatch({ store, rules, audit, clock, instanceId: 'x', rng: () => 1 }, APPROVER, TYPE, ids, 'batch-key-1');
    expect(res.approved).toEqual(ids);
    expect(res.rejected).toEqual([]);
    expect(audit.entries.filter((e) => e.action === 'inbox.approval.decided')).toHaveLength(3);
    expect(audit.entries.every((e) => (e.meta as { batch?: boolean }).batch === true)).toBe(true);
    expect(store.snapshot().every((r) => r.status === 'approved_draft')).toBe(true);
  });

  it('serwer ponownie sprawdza reguly: pozycja z taintem lub spoza reguly jest odrzucona, reszta przechodzi', async () => {
    const { store, rules } = await setup();
    const good = await seed(store);
    const bad = await seed(store, { taint: 'untrusted' });
    const audit = new FakeAuditSink();
    const res = await approveBatch({ store, rules, audit, clock, instanceId: 'x', rng: () => 1 }, APPROVER, TYPE, [good, bad], 'k2');
    expect(res.approved).toEqual([good]);
    expect(res.rejected).toEqual([{ approvalId: bad, reason: 'taint' }]);
    expect(store.snapshot().find((r) => r.id === bad)?.status).toBe('pending');
  });

  it('viewer nie moze zatwierdzac; powtorzenie z tym samym kluczem jest idempotentne', async () => {
    const { store, rules } = await setup();
    const id = await seed(store);
    const audit = new FakeAuditSink();
    const deps = { store, rules, audit, clock, instanceId: 'x', rng: () => 1 };
    await expect(approveBatch(deps, { id: 'v', role: 'viewer' }, TYPE, [id], 'k3')).rejects.toThrow(/rola/);
    await approveBatch(deps, APPROVER, TYPE, [id], 'k3');
    const again = await approveBatch(deps, APPROVER, TYPE, [id], 'k3');
    expect(again.approved).toEqual([]);
    expect(audit.entries).toHaveLength(1);
  });
});

describe('metryka: odsetek zatwierdzen bez edycji per proces', () => {
  it('liczy per typ procesu, pomija odrzucone i pozycje kontrolne, brak danych osoby', () => {
    const r = editFreeRateByProcess([
      { type: 'a', outcome: 'approved', controlItem: false },
      { type: 'a', outcome: 'approved', controlItem: false },
      { type: 'a', outcome: 'edited', controlItem: false },
      { type: 'a', outcome: 'rejected', controlItem: false },
      { type: 'a', outcome: 'control_missed', controlItem: true },
      { type: 'b', outcome: 'edited', controlItem: false },
    ]);
    expect(r.a).toEqual({ decided: 3, edit_free: 2, rate: 2 / 3 });
    expect(r.b).toEqual({ decided: 1, edit_free: 0, rate: 0 });
    expect(JSON.stringify(r)).not.toMatch(/approver|person/);
  });
});
