import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { wireCollections } from '../../src/collections/wire.js';
import { buildBankExecDeps, isBankExecFlagOn } from '../../src/p2p/bank-exec-wire.js';
import { InMemoryPaymentExecStore, PaymentExecHandler } from '../../src/p2p/payment-exec.js';
import { PG_APPROVER_ROLE } from '../../src/p2p/payment-exec-pg-store.js';

const IBAN = 'b'.repeat(64);
const db = { query: async () => ({ rows: [] }) };

function build(env: Record<string, string | undefined>) {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z')); // 11:00 Warszawa
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const store = new InMemoryPaymentExecStore();
  store.limitRows.set('default', { dailyLimitMinor: 5_000_000n, perTxLimitMinor: 2_000_000n });
  store.beneficiaries.add(IBAN);
  store.drafts.set('d1', { id: 'd1', authorPersonId: 'author', amountMinor: 100_000n, ibanHash: IBAN, status: 'draft', referenceAmountsMinor: [100_000n], invoiceIbanHash: IBAN });
  const deps = buildBankExecDeps({ db, clock, env, killSwitch, audit, store });
  return { deps, store, audit, clock };
}

describe('bank-exec: podlaczenie w kompozycji (tylko draft + czlowiek)', () => {
  it('domyslnie wylaczone: brak zaleznosci i brak handlera', () => {
    expect(isBankExecFlagOn({})).toBe(false);
    const { deps, audit, clock } = build({});
    expect(deps).toBeUndefined();
    const w = wireCollections({ db, clock, env: {}, inbox: new FakeInboxSink(), audit });
    expect(w.bankExec).toBeUndefined();
  });

  it('flaga ACOS_BANK_EXEC_ENABLED=1 buduje handler', () => {
    const env = { ACOS_BANK_EXEC_ENABLED: '1' };
    const { deps, audit, clock } = build(env);
    expect(deps).toBeDefined();
    const w = wireCollections({ db, clock, env, inbox: new FakeInboxSink(), audit, ...(deps ? { bankExec: deps } : {}) });
    expect(w.bankExec).toBeInstanceOf(PaymentExecHandler);
  });

  it('bez zatwierdzenia czlowieka platnosc nie idzie; po zatwierdzeniu zostaje pending (zero realnego przelewu)', async () => {
    const { deps, store } = build({ ACOS_BANK_EXEC_ENABLED: '1' });
    const h = new PaymentExecHandler(deps!);
    expect(await h.handle({ draftId: 'd1', correlationId: 'c' })).toMatchObject({ ok: false, code: 'APPROVALS_MISSING' });
    store.approvalRows.set('d1', [{ personId: 'author', role: PG_APPROVER_ROLE }]);
    expect(await h.handle({ draftId: 'd1', correlationId: 'c' })).toMatchObject({ ok: false, code: 'SELF_APPROVAL' });
    store.approvalRows.set('d1', [{ personId: 'cfo', role: PG_APPROVER_ROLE }]);
    expect(await h.handle({ draftId: 'd1', correlationId: 'c' })).toMatchObject({ ok: true, status: 'pending', reused: false });
    expect(store.executions.map((e) => e.status)).toEqual(['pending']);
    expect(await h.handle({ draftId: 'd1', correlationId: 'c' })).toMatchObject({ ok: true, reused: true });
  });

  it('cisza nocna 19:00-06:55 blokuje wykonanie', async () => {
    const { deps, clock, store } = build({ ACOS_BANK_EXEC_ENABLED: '1' });
    store.approvalRows.set('d1', [{ personId: 'cfo', role: PG_APPROVER_ROLE }]);
    clock.advance(9 * 3_600_000); // 20:00 Warszawa
    expect(await new PaymentExecHandler(deps!).handle({ draftId: 'd1', correlationId: 'c' })).toMatchObject({ ok: false, code: 'NIGHT_QUIET' });
  });
});
