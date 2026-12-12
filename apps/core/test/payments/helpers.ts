import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryPaymentExecStore, PaymentExecHandler, type BankExecGateway, type PaymentDraftView } from '../../src/p2p/payment-exec.js';
import { DEFAULT_TWO_PERSON_THRESHOLD_MINOR } from '../../src/policy/four-eyes.js';

export const IBAN_HASH = 'a'.repeat(64);
export const DAY = new Date('2026-12-01T10:00:00Z'); // 11:00 Warszawa

export class FakeBank implements BankExecGateway {
  readonly mode = 'execute';
  calls = 0;
  private readonly byKey = new Map<string, string>();
  async executePayment(draftId: string, key: string) {
    const prior = this.byKey.get(key);
    if (prior !== undefined) return { externalRef: prior, status: 'executed' as const, reused: true };
    this.calls += 1;
    const ref = `pay-${draftId}-${this.calls}`;
    this.byKey.set(key, ref);
    return { externalRef: ref, status: 'executed' as const, reused: false };
  }
  async compensate() {
    return { via: 'refund_payment_draft' };
  }
}

export function setup(opts: { now?: Date; executeEnabled?: boolean } = {}) {
  const now = opts.now ?? DAY;
  const store = new InMemoryPaymentExecStore();
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const bank = new FakeBank();
  store.limitRows.set('default', { dailyLimitMinor: 5_000_000n, perTxLimitMinor: 2_000_000n });
  store.beneficiaries.add(IBAN_HASH);
  const handler = new PaymentExecHandler({
    bank,
    store,
    killSwitch,
    audit,
    clock: { now: () => now },
    fourEyes: { thresholdMinor: DEFAULT_TWO_PERSON_THRESHOLD_MINOR, authorizedRoles: ['cfo', 'accountant'] },
    executeEnabled: async () => opts.executeEnabled ?? true,
  });
  const draft = (id: string, amountMinor: bigint, extra: Partial<PaymentDraftView> = {}): PaymentDraftView => {
    const d: PaymentDraftView = {
      id,
      authorPersonId: 'author',
      amountMinor,
      ibanHash: IBAN_HASH,
      status: 'draft',
      referenceAmountsMinor: [amountMinor],
      invoiceIbanHash: IBAN_HASH,
      ...extra,
    };
    store.drafts.set(id, d);
    return d;
  };
  const approve = (id: string, ...people: Array<[string, string]>) => {
    store.approvalRows.set(id, people.map(([personId, role]) => ({ personId, role })));
  };
  return { store, audit, killSwitch, bank, handler, draft, approve };
}
