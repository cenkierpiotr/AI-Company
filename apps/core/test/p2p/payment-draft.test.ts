import { describe, expect, it } from 'vitest';
import {
  InMemoryPaymentDraftStore,
  PaymentDraftError,
  PaymentDraftService,
  hashIban,
  type BankDraftGateway,
  type BankDraftReceipt,
  type BankDraftRequest,
  type CreatePaymentDraftInput,
} from '../../src/p2p/payment-draft.js';
import type { CheckResult } from '../../src/p2p/counterparty-store.js';
import { RecordingAudit } from './helpers.js';

const IBAN = '61109010140000071219812874';
const VAT_IBAN = '27114020040000300201355387';
const ACTOR = '11111111-1111-4111-8111-111111111111';

class FakeBank implements BankDraftGateway {
  mode = 'draft';
  readonly created: BankDraftRequest[] = [];
  readonly cancelled: string[] = [];
  private n = 0;
  async createDraft(req: BankDraftRequest): Promise<BankDraftReceipt> {
    this.created.push(req);
    return { externalRef: `ext-${++this.n}`, reused: false };
  }
  async cancelDraft(ref: string): Promise<void> {
    this.cancelled.push(ref);
  }
}

const vendorOk: CheckResult = { status: 'ok', reasons: [], mpp: false, fingerprint: 'f' };

function setup(opts: { incident?: boolean } = {}) {
  const store = new InMemoryPaymentDraftStore();
  const bank = new FakeBank();
  const audit = new RecordingAudit();
  const svc = new PaymentDraftService({ store, bank, audit, hasOpenIncident: async () => opts.incident === true });
  return { store, bank, audit, svc };
}

const base = (over: Partial<CreatePaymentDraftInput> = {}): CreatePaymentDraftInput => ({
  invoiceId: 'inv-1',
  grossMinor: 12300n,
  iban: IBAN,
  vendor: vendorOk,
  match: { result: 'ok' },
  actorId: ACTOR,
  ...over,
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof PaymentDraftError) return e.code;
    throw e;
  }
  return 'no_error';
}

describe('PaymentDraftService', () => {
  it('tworzy szkic, zapisuje hash IBAN (nie jawny numer) i audyt bez PII', async () => {
    const { svc, store, audit } = setup();
    const r = await svc.createDraft(base());
    expect(r.reused).toBe(false);
    expect(r.draft.status).toBe('draft');
    expect(r.draft.ibanHash).toBe(hashIban(IBAN));
    expect(JSON.stringify([...store.records.values()], (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toContain(IBAN);
    expect(audit.entries.map((e) => e.action)).toEqual(['p2p.payment_draft.created']);
    expect(JSON.stringify(audit.entries)).not.toContain(IBAN);
  });

  it('drugi szkic dla tej samej faktury (inna kwota) jest odrzucony', async () => {
    const { svc } = setup();
    await svc.createDraft(base());
    expect(await code(svc.createDraft(base({ grossMinor: 999n })))).toBe('draft_exists');
  });

  it('ten sam klucz idempotencji zwraca istniejacy szkic bez ponownego wywolania banku', async () => {
    const { svc, bank } = setup();
    const a = await svc.createDraft(base());
    const b = await svc.createDraft(base());
    expect(b.reused).toBe(true);
    expect(b.draft.id).toBe(a.draft.id);
    expect(bank.created).toHaveLength(1);
  });

  it('anulowanie zapisuje audyt i zwalnia blokade, po czym nowy szkic jest dozwolony', async () => {
    const { svc, audit, bank } = setup();
    const a = await svc.createDraft(base());
    await svc.cancelDraft(a.draft.id, ACTOR, 'wrong_amount');
    expect(bank.cancelled).toEqual([a.draft.externalRef]);
    expect(audit.entries.at(-1)?.action).toBe('p2p.payment_draft.cancelled');
    expect(await code(svc.cancelDraft(a.draft.id, ACTOR, 'wrong_amount'))).toBe('already_cancelled');
    const b = await svc.createDraft(base({ grossMinor: 15000n }));
    expect(b.draft.id).not.toBe(a.draft.id);
    expect(b.reused).toBe(false);
  });

  it('kod powodu anulowania musi byc kodem technicznym', async () => {
    const { svc } = setup();
    const a = await svc.createDraft(base());
    expect(await code(svc.cancelDraft(a.draft.id, ACTOR, 'Jan Kowalski prosi'))).toBe('reason_invalid');
  });

  it('rachunek spoza bialej listy (vendor nie ok) jest odrzucony', async () => {
    const { svc } = setup();
    expect(await code(svc.createDraft(base({ vendor: { ...vendorOk, status: 'blocked', reasons: ['account_not_on_whitelist'] } })))).toBe('vendor_not_ok');
    expect(await code(svc.createDraft(base({ vendor: { ...vendorOk, status: 'needs_attention' } })))).toBe('vendor_not_ok');
  });

  it('match <> ok bez zatwierdzonego wyjatku jest blokowany, z wyjatkiem przechodzi', async () => {
    const { svc } = setup();
    expect(await code(svc.createDraft(base({ match: { result: 'mismatch' } })))).toBe('match_not_ok');
    expect(await code(svc.createDraft(base({ match: { result: 'missing_doc' } })))).toBe('match_not_ok');
    const r = await svc.createDraft(base({ match: { result: 'mismatch', exceptionApprovalId: 'appr-1' } }));
    expect(r.draft.status).toBe('draft');
  });

  it('otwarty incydent blokuje szkic', async () => {
    const { svc } = setup({ incident: true });
    expect(await code(svc.createDraft(base()))).toBe('open_incident');
  });

  it('konektor poza trybem draft blokuje szkic', async () => {
    const { svc, bank } = setup();
    bank.mode = 'execute';
    expect(await code(svc.createDraft(base()))).toBe('connector_not_draft');
    expect(bank.created).toHaveLength(0);
  });

  it('blokady zostawiaja audyt z kodem powodu', async () => {
    const { svc, audit } = setup({ incident: true });
    await code(svc.createDraft(base()));
    expect(audit.entries[0]?.action).toBe('p2p.payment_draft.blocked');
    expect(audit.entries[0]?.meta).toMatchObject({ reason_code: 'open_incident' });
  });

  it('MPP rozdziela kwoty: netto na rachunek kontrahenta, VAT na rachunek VAT', async () => {
    const { svc, bank } = setup();
    const r = await svc.createDraft(
      base({ vendor: { ...vendorOk, mpp: true }, vat: { amountMinor: 2300n, iban: VAT_IBAN } }),
    );
    expect(r.draft.variant).toBe('mpp');
    expect(r.draft.amountMinor).toBe(10000n);
    expect(r.draft.vatMinor).toBe(2300n);
    expect(r.draft.amountMinor + (r.draft.vatMinor ?? 0n)).toBe(r.draft.grossMinor);
    expect(r.draft.vatIbanHash).toBe(hashIban(VAT_IBAN));
    expect(bank.created[0]?.vat).toEqual({ amountMinor: 2300n, iban: VAT_IBAN });
  });

  it('MPP bez kwoty VAT jest odrzucony', async () => {
    const { svc } = setup();
    expect(await code(svc.createDraft(base({ vendor: { ...vendorOk, mpp: true } })))).toBe('mpp_vat_missing');
  });
});
