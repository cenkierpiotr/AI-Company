import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { PgInboxStore } from '../../src/inbox/index.js';
import type { DecideCommand } from '../../src/inbox/store.js';
import type { InboxItem } from '../../src/policy/engine.js';
import { FakeInboxPool } from './fake-inbox-pool.js';

// H2: testy jednostkowe PgInboxStore na pamieciowej atrapie puli (bez Dockera).
// Ten sam kontrakt co InMemoryInboxStore; zgodnosc z Postgresem: pg-inbox-store.int.test.ts.

let pool: FakeInboxPool;
let store: PgInboxStore;
const approver = '11111111-1111-4111-8111-111111111111';

const item = (over: Record<string, unknown> = {}): InboxItem => ({
  intentId: randomUUID(),
  agentId: randomUUID(),
  type: 'intent.crm.send_email',
  requiresContentPreview: true,
  payload: { to: 'klient@example.invalid', subject: 'Oferta' },
  taint: 'internal' as const,
  ...over,
});

function decideCmd(approvalId: string, over: Partial<DecideCommand> = {}): DecideCommand {
  return {
    approvalId,
    decision: 'approve',
    approverId: approver,
    idempotencyKey: randomUUID(),
    fingerprint: 'f'.repeat(64),
    piiRef: null,
    expandedSections: 2,
    outcome: 'approved',
    subject: 'evt.approval.decided',
    envelope: { type: 'evt.approval.decided' },
    ...over,
  };
}

beforeEach(() => {
  pool = new FakeInboxPool(() => new Date(1_700_000_000_000));
  store = new PgInboxStore(pool, { rng: () => 0.5 });
});

// W bazie intencje zaklada policy-engine, store dokłada tylko pozycje inboxu;
// wyjątkiem są pozycje kontrolne, które zakładają sobie techniczną intencję same.
const push = async (it: ReturnType<typeof item>): Promise<void> => {
  if (it.control !== true) pool.seedIntent(it.intentId, it.type, it.requiresContentPreview);
  await store.enqueue(it);
};

describe('PgInboxStore: enqueue i odczyt', () => {
  it('zapisuje pozycje ze strefa wyliczona regula i szkicem', async () => {
    const it1 = item();
    await push(it1);
    const rows = await store.list({ limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      intentId: it1.intentId,
      agentId: it1.agentId,
      type: it1.type,
      zone: 'attention',
      status: 'pending',
      requiresContentPreview: true,
      approverId: null,
      decidedAt: null,
      shownAt: null,
      controlItem: false,
    });
    expect(await store.draft(rows[0]!.id)).toEqual({ type: it1.type, taint: 'internal', payload: it1.payload });
  });

  it('jest idempotentny po intentId (drugi enqueue nie tworzy wiersza)', async () => {
    const it1 = item();
    await push(it1);
    await store.enqueue(it1);
    expect(await store.list({ limit: 10 })).toHaveLength(1);
  });

  it('strefa critical dla platnosci, routine dla bez podgladu', async () => {
    await push(item({ type: 'intent.payment.send', requiresContentPreview: false }));
    await push(item({ type: 'intent.crm.tag', requiresContentPreview: false, taint: 'trusted' }));
    expect((await store.list({ zone: 'critical', limit: 10 })).map((r) => r.type)).toEqual(['intent.payment.send']);
    expect((await store.list({ zone: 'routine', limit: 10 })).map((r) => r.type)).toEqual(['intent.crm.tag']);
  });

  it('list sortuje po strefie, potem czasie i respektuje limit', async () => {
    await push(item({ type: 'intent.crm.tag', requiresContentPreview: false, taint: 'trusted' }));
    await push(item({ type: 'intent.payment.send' }));
    await push(item());
    const rows = await store.list({ limit: 2 });
    expect(rows.map((r) => r.zone)).toEqual(['critical', 'attention']);
  });

  it('get zwraca null dla nieznanego id, draft rowniez', async () => {
    expect(await store.get(randomUUID())).toBeNull();
    expect(await store.draft(randomUUID())).toBeNull();
  });

  it('brak payloadu i taint daje pusty szkic untrusted', async () => {
    await push(item({ payload: undefined, taint: undefined }));
    const id = (await store.list({ limit: 1 }))[0]!.id;
    expect(await store.draft(id)).toEqual({ type: 'intent.crm.send_email', taint: 'untrusted', payload: {} });
  });

  it('sampling audytu tylko dla stref routine', async () => {
    // rng 0.5 jest powyzej progu AUDIT_SAMPLE_RATE, wiec routine tez nie lapie proby
    await push(item({ type: 'intent.crm.tag', requiresContentPreview: false, taint: 'trusted' }));
    await push(item({ type: 'intent.payment.send' }));
    expect((await store.list({ limit: 10 })).every((r) => !r.auditSample)).toBe(true);
  });

  it('markShown zapisuje tylko pierwsze wyswietlenie', async () => {
    await push(item());
    const id = (await store.list({ limit: 1 }))[0]!.id;
    await store.markShown(id);
    const first = (await store.get(id))!.shownAt;
    await store.markShown(id);
    expect((await store.get(id))!.shownAt).toEqual(first);
    expect(first).not.toBeNull();
  });
});

describe('PgInboxStore: decyzja', () => {
  const seed = async () => {
    await push(item());
    return (await store.list({ limit: 1 }))[0]!.id;
  };

  it('zatwierdzenie: status approved_draft, outbox, metryki, hook w tej samej transakcji', async () => {
    const id = await seed();
    const seen: string[] = [];
    const res = await store.decide(decideCmd(id), async (rec) => {
      seen.push(rec.id);
    });
    expect(res).toMatchObject({ kind: 'ok', replayed: false });
    const rec = await store.get(id);
    expect(rec).toMatchObject({ status: 'approved_draft', approverId: approver });
    expect(rec!.decidedAt).not.toBeNull();
    expect(seen).toEqual([id]);
    expect(pool.outbox).toHaveLength(1);
    expect(await store.metricRows()).toEqual([
      {
        zone: 'attention',
        shownAt: null,
        decidedAt: rec!.decidedAt,
        expandedSections: 2,
        outcome: 'approved',
        controlItem: false,
        auditSample: false,
      },
    ]);
  });

  it('odrzucenie: status rejected', async () => {
    const id = await seed();
    expect((await store.decide(decideCmd(id, { decision: 'reject', outcome: 'rejected' }), async () => undefined)).kind).toBe('ok');
    expect((await store.get(id))!.status).toBe('rejected');
  });

  it('nieznana pozycja to not_found', async () => {
    expect((await store.decide(decideCmd(randomUUID()), async () => undefined)).kind).toBe('not_found');
  });

  it('ten sam klucz i fingerprint to replay, inny fingerprint to konflikt', async () => {
    const id = await seed();
    const cmd = decideCmd(id);
    expect((await store.decide(cmd, async () => undefined)).kind).toBe('ok');
    const again = await store.decide(cmd, async () => undefined);
    expect(again).toMatchObject({ kind: 'ok', replayed: true });
    const conflict = await store.decide({ ...cmd, fingerprint: 'e'.repeat(64) }, async () => undefined);
    expect(conflict.kind).toBe('idempotency_conflict');
  });

  it('druga decyzja innym kluczem to already_decided', async () => {
    const id = await seed();
    await store.decide(decideCmd(id), async () => undefined);
    expect((await store.decide(decideCmd(id), async () => undefined)).kind).toBe('already_decided');
  });

  it('blad hooka przerywa decyzje (brak outboxa i metryk, pozycja dalej pending)', async () => {
    const id = await seed();
    await expect(
      store.decide(decideCmd(id), async () => {
        throw new Error('audyt padl');
      }),
    ).rejects.toThrow('audyt padl');
    expect(pool.outbox).toHaveLength(0);
    expect(await store.metricRows()).toHaveLength(0);
    expect((await store.get(id))!.status).toBe('pending');
  });

  it('recentApprovals zwraca czasy tylko dla zatwierdzen danego decydenta', async () => {
    const id = await seed();
    await store.decide(decideCmd(id), async () => undefined);
    expect(await store.recentApprovals(approver, 0)).toHaveLength(1);
    expect(await store.recentApprovals('22222222-2222-4222-8222-222222222222', 0)).toEqual([]);
    expect(await store.recentApprovals(approver, 1_800_000_000_000)).toEqual([]);
  });
});

describe('PgInboxStore: pozycje kontrolne', () => {
  it('pozycja kontrolna jest zapisywana (wlasna intencja techniczna) i nie trafia do outboxa', async () => {
    await push(item({ control: true, requiresContentPreview: false }));
    const rows = await store.list({ limit: 10 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ controlItem: true, auditSample: false });
    const id = rows[0]!.id;
    const res = await store.decide(decideCmd(id, { decision: 'reject', outcome: 'control_caught' }), async () => undefined);
    expect(res.kind).toBe('ok');
    expect(pool.outbox).toHaveLength(0);
    expect((await store.metricRows())[0]).toMatchObject({ controlItem: true, outcome: 'control_caught' });
  });

  it('pozycja kontrolna nie dostaje proby audytowej', async () => {
    const withSample = new PgInboxStore(pool, { rng: () => 0 });
    await withSample.enqueue(item({ control: true, requiresContentPreview: false }));
    expect((await withSample.list({ limit: 1 }))[0]!.auditSample).toBe(false);
  });
});
