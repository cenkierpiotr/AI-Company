import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeJpkConnector } from '@acos/connector-jpk';
import { FakeZusConnector } from '@acos/connector-zus';
import { FakeEdeklaracjaConnector } from '@acos/connector-edeklaracje';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { AuthorityError, AuthorityService, ledgerToJpkPayload, type AuthorityActor } from '../../src/authorities/service.js';
import { InMemoryAuthorityStore } from '../../src/authorities/store.js';
import { createAuthorities, isAuthoritiesEnabled } from '../../src/authorities/wire.js';
import { AUTHORITY_SUBMIT_INTENT, type LedgerRow } from '../../src/authorities/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN: AuthorityActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: AuthorityActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000c08' };
const row: LedgerRow = { docNo: 'FV/Lumera/1', counterpartyNip: '5260250995', netMinor: 10000, vatMinor: 2300, side: 'sales' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryAuthorityStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const jpk = new FakeJpkConnector();
  const zus = new FakeZusConnector();
  const ede = new FakeEdeklaracjaConnector();
  let n = 0;
  const svc = new AuthorityService({ clock, store, inbox, audit, ports: { jpk_v7: jpk, zus_dra: zus, edeklaracja: ede }, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, jpk, zus, ede, svc };
}

describe('urzedy: szkic i zatwierdzenie', () => {
  it('szkic JPK zawiera tylko dane z ksiag (nadmiarowe pola nie wchodza)', async () => {
    const s = setup();
    const dirty = [{ ...row, note: 'dane osobowe', email: 'x@y.pl' }] as unknown as LedgerRow[];
    const { filing } = await s.svc.prepare('jpk_v7', '2026-11', ledgerToJpkPayload(dirty), AGENT);
    expect(filing.status).toBe('draft');
    const stored = [...s.jpk.drafts.values()][0]!;
    expect(Object.keys(stored.payload.entries[0]!).sort()).toEqual(['counterpartyNip', 'docNo', 'netMinor', 'side', 'vatMinor']);
    // surowy payload z dodatkowym polem jest odrzucany
    await expect(s.svc.prepare('jpk_v7', '2026-11', { entries: dirty }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('prepare jest idempotentny', async () => {
    const s = setup();
    const a = await s.svc.prepare('jpk_v7', '2026-11', ledgerToJpkPayload([row]), AGENT);
    const b = await s.svc.prepare('jpk_v7', '2026-11', ledgerToJpkPayload([row]), AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(b.filing.id).toBe(a.filing.id);
    expect(s.store.filings.size).toBe(1);
  });

  it('bez zatwierdzenia nic nie jest skladane; agent nie moze zlozyc', async () => {
    const s = setup();
    const { filing } = await s.svc.prepare('jpk_v7', '2026-11', ledgerToJpkPayload([row]), AGENT);
    await expect(s.svc.decide(filing.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.requestApproval(filing.id, AGENT);
    await expect(s.svc.decide(filing.id, true, AGENT)).rejects.toBeInstanceOf(AuthorityError);
    expect(s.jpk.submitCalls).toBe(0);
    expect(s.inbox.items[0]).toMatchObject({ type: AUTHORITY_SUBMIT_INTENT, requiresContentPreview: true });
  });

  it('zatwierdzenie czlowieka sklada raz, termin zamyka sie; odmowa nie sklada', async () => {
    const s = setup();
    await s.svc.addDeadline('jpk_v7', '2026-11', '2026-12-25', HUMAN);
    const { filing } = await s.svc.prepare('jpk_v7', '2026-11', ledgerToJpkPayload([row]), AGENT);
    await s.svc.requestApproval(filing.id, AGENT);
    await expect(s.svc.requestApproval(filing.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    const done = await s.svc.decide(filing.id, true, HUMAN);
    expect(done).toMatchObject({ status: 'submitted', decidedBy: HUMAN.id });
    expect(done.receiptRef).toMatch(/^FAKE-JPK-/);
    expect(s.jpk.submitCalls).toBe(1);
    await expect(s.svc.decide(filing.id, true, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(s.jpk.submitCalls).toBe(1);
    expect(await s.svc.dueSoon(60)).toHaveLength(0);

    const z = await s.svc.prepare('zus_dra', '2026-11', { insuredCount: 3, contributionsMinor: 100 }, AGENT);
    await s.svc.requestApproval(z.filing.id, AGENT);
    expect((await s.svc.decide(z.filing.id, false, HUMAN)).status).toBe('rejected');
    expect(s.zus.submitCalls).toBe(0);
  });

  it('terminarz: otwarte terminy w oknie, idempotentnie', async () => {
    const s = setup();
    await s.svc.addDeadline('zus_dra', '2026-11', '2026-12-05', HUMAN);
    const again = await s.svc.addDeadline('zus_dra', '2026-11', '2026-12-05', HUMAN);
    await s.svc.addDeadline('edeklaracja', '2026-11', '2027-03-01', HUMAN);
    expect(again.created).toBe(false);
    expect((await s.svc.dueSoon(7)).map((d) => d.kind)).toEqual(['zus_dra']);
    await expect(s.svc.addDeadline('zus_dra', '2026-13', '2026-12-05', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('urzedy: wire i definicje', () => {
  it('modul domyslnie wylaczony', () => {
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) } as never, clock: s.clock, inbox: s.inbox, audit: s.audit, ports: { jpk_v7: s.jpk, zus_dra: s.zus, edeklaracja: s.ede } };
    expect(isAuthoritiesEnabled({})).toBe(false);
    expect(createAuthorities({ ...w, env: {} })).toBeUndefined();
    expect(createAuthorities({ ...w, env: { AUTHORITIES_ENABLED: '1' } })?.service).toBeInstanceOf(AuthorityService);
  });

  it('proces i agent: yaml poprawny, zatwierdzenie krytyczne', () => {
    const p = parse(readFileSync(resolve(ROOT, 'processes/authority-filing.yaml'), 'utf8')) as { steps: { kind: string; zone?: string; intent_type?: string }[] };
    expect(p.steps.at(-1)).toMatchObject({ kind: 'approval', zone: 'critical', intent_type: AUTHORITY_SUBMIT_INTENT });
    const a = parse(readFileSync(resolve(ROOT, 'agents/authorities/filing-drafter.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
  });
});
