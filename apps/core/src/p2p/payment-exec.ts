// M6-T02: handler `cmd.payment.execute`. JEDYNA sciezka wykonania przelewu: nikt inny w repo nie wola
// `executePayment` (egzekwuje test statyczny payment-exec-single-path.test.ts).
// Kolejnosc bramek (fail closed): kill-switch -> tryb execute -> cisza nocna -> szkic -> beneficjent/odchylenie
// (obwod bezpieczenstwa) -> limity -> cztery oczy -> idempotencja -> wykonanie -> audyt.
import { createHash } from 'node:crypto';
import { cmdSubject, createError, type ActionableError, type AuditSink } from '@acos/contracts';
import { evaluateFourEyes, type Approval, type FourEyesConfig } from '../policy/four-eyes.js';
import { isQuietHours, type NightModeSettings } from '../settings/night-mode.js';
import { killSwitchGate, type KillSwitchService } from '../safety/kill-switch.js';

export const PAYMENT_EXEC_COMMAND = cmdSubject('payment', 'execute');
export const CONNECTOR_ID = 'bank-exec';
/** Cisza nocna serwer testowy/instancji: 19:00-06:55 czasu warszawskiego (jawna strefa, nie strefa procesu). */
export const PAYMENT_NIGHT: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
/** Odchylenie kwoty od faktury/PO/WZ powyzej 30% zatrzymuje platnosc. */
export const DEVIATION_LIMIT_PERCENT = 30n;

/** Port banku zdefiniowany w core (konektor bank-exec implementuje go strukturalnie). */
export interface BankExecGateway {
  readonly mode: string;
  executePayment(draftId: string, idempotencyKey: string): Promise<{ externalRef: string; status: 'pending' | 'executed'; reused: boolean }>;
  compensate(externalRef: string): Promise<{ via: string }>;
}

export interface PaymentDraftView {
  id: string;
  authorPersonId: string;
  amountMinor: bigint;
  ibanHash: string;
  status: 'draft' | 'cancelled';
  /** Kwoty referencyjne z faktury, PO i WZ (grosze); platnosc musi miescic sie w 30% od kazdej podanej. */
  referenceAmountsMinor: readonly bigint[];
  /** Hash rachunku z faktury (np. z bialej listy/KSeF); rozbieznosc = podejrzenie podmiany IBAN. */
  invoiceIbanHash: string | null;
}

export interface PaymentLimits {
  dailyLimitMinor: bigint;
  perTxLimitMinor: bigint;
}

export interface PaymentExecStore {
  getDraft(id: string): Promise<PaymentDraftView | null>;
  approvals(draftId: string): Promise<Approval[]>;
  limits(scope: string): Promise<PaymentLimits | null>;
  isKnownBeneficiary(ibanHash: string): Promise<boolean>;
  /** Suma platnosci pending/executed utworzonych w biezacej dobie warszawskiej. */
  spentToday(scope: string, now: Date): Promise<bigint>;
  spentTodayToBeneficiary(ibanHash: string, now: Date): Promise<bigint>;
  findExecutionByKey(key: string): Promise<{ externalRef: string; status: string } | null>;
  recordExecution(r: {
    draftId: string;
    amountMinor: bigint;
    ibanHash: string;
    scope: string;
    idempotencyKey: string;
    status: 'held' | 'pending' | 'executed';
    externalRef: string | null;
    heldReason: string | null;
    now: Date;
  }): Promise<void>;
}

export type PaymentExecCode =
  | 'KILL_SWITCH'
  | 'EXECUTE_NOT_ENABLED'
  | 'NIGHT_QUIET'
  | 'DRAFT_NOT_FOUND'
  | 'DRAFT_NOT_ACTIVE'
  | 'HELD'
  | 'LIMIT_PER_TX'
  | 'LIMIT_DAILY'
  | 'APPROVALS_MISSING'
  | 'SELF_APPROVAL'
  | 'NOT_AUTHORIZED'
  | 'NO_LIMITS';

export type PaymentExecResult =
  | { ok: true; externalRef: string; status: 'pending' | 'executed'; reused: boolean }
  | { ok: false; code: PaymentExecCode; error?: ActionableError; heldReason?: string };

export interface PaymentExecDeps {
  bank: BankExecGateway;
  store: PaymentExecStore;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  clock: { now(): Date };
  fourEyes: FourEyesConfig;
  /** Odpowiednik connector_modes.execute dla konektora bank (wlaczane recznie). */
  executeEnabled: () => Promise<boolean>;
  scope?: string;
}

function deviates(amount: bigint, ref: bigint): boolean {
  if (ref <= 0n) return true;
  const diff = amount > ref ? amount - ref : ref - amount;
  return diff * 100n > ref * DEVIATION_LIMIT_PERCENT;
}

export class PaymentExecHandler {
  readonly command = PAYMENT_EXEC_COMMAND;
  constructor(private readonly d: PaymentExecDeps) {}

  private async deny(code: PaymentExecCode, draftId: string, extra: Partial<PaymentExecResult> = {}): Promise<PaymentExecResult> {
    await this.d.audit.append({
      actor: { kind: 'system', id: 'payment-exec' },
      action: 'payment.execute.denied',
      meta: { draft_id: draftId, result: code },
    });
    return { ok: false, code, ...extra } as PaymentExecResult;
  }

  async handle(cmd: { draftId: string; correlationId: string }): Promise<PaymentExecResult> {
    const d = this.d;
    const now = d.clock.now();
    const scope = d.scope ?? 'default';

    const gate = await killSwitchGate(d.killSwitch, { connectorId: CONNECTOR_ID }, cmd.correlationId);
    if (!gate.ok) return this.deny('KILL_SWITCH', cmd.draftId, { error: gate.error });
    if (d.bank.mode !== 'execute' || !(await d.executeEnabled())) return this.deny('EXECUTE_NOT_ENABLED', cmd.draftId);
    if (isQuietHours(now, PAYMENT_NIGHT)) {
      return this.deny('NIGHT_QUIET', cmd.draftId, {
        error: createError({ code: 'FORBIDDEN', message: 'Cisza nocna 19:00-06:55: platnosc zostanie wykonana po jej zakonczeniu.', correlation_id: cmd.correlationId }),
      });
    }

    const draft = await d.store.getDraft(cmd.draftId);
    if (draft === null) return this.deny('DRAFT_NOT_FOUND', cmd.draftId);
    if (draft.status !== 'draft') return this.deny('DRAFT_NOT_ACTIVE', cmd.draftId);

    const idemKey = this.key(draft);
    const prior = await d.store.findExecutionByKey(idemKey);
    if (prior !== null) {
      return { ok: true, externalRef: prior.externalRef, status: prior.status === 'pending' ? 'pending' : 'executed', reused: true };
    }

    // Obwod bezpieczenstwa finansow: nowe konto lub odchylenie >30% = held, a przy podejrzeniu podmiany/odchyleniu kill-switch.
    const known = await d.store.isKnownBeneficiary(draft.ibanHash);
    const ibanSwap = draft.invoiceIbanHash !== null && draft.invoiceIbanHash !== draft.ibanHash;
    const amountAnomaly = draft.referenceAmountsMinor.length === 0 || draft.referenceAmountsMinor.some((r) => deviates(draft.amountMinor, r));
    if (ibanSwap || amountAnomaly || !known) {
      const heldReason = ibanSwap ? 'iban_mismatch' : amountAnomaly ? 'amount_deviation' : 'new_beneficiary';
      if (ibanSwap || amountAnomaly) {
        await d.killSwitch.engage({ scope: 'connector', targetId: CONNECTOR_ID }, { kind: 'system', id: 'payment-exec' }, `finance_hold:${heldReason}`);
      }
      await d.store.recordExecution({ draftId: draft.id, amountMinor: draft.amountMinor, ibanHash: draft.ibanHash, scope, idempotencyKey: idemKey, status: 'held', externalRef: null, heldReason, now });
      return this.deny('HELD', cmd.draftId, { heldReason });
    }

    const limits = await d.store.limits(scope);
    if (limits === null) return this.deny('NO_LIMITS', cmd.draftId);
    if (draft.amountMinor > limits.perTxLimitMinor) return this.deny('LIMIT_PER_TX', cmd.draftId);
    const spent = await d.store.spentToday(scope, now);
    if (spent + draft.amountMinor > limits.dailyLimitMinor) return this.deny('LIMIT_DAILY', cmd.draftId);

    const verdict = evaluateFourEyes(d.fourEyes, {
      authorPersonId: draft.authorPersonId,
      amountMinor: draft.amountMinor,
      sameBeneficiaryTodayMinor: await d.store.spentTodayToBeneficiary(draft.ibanHash, now),
      newBeneficiary: false,
      approvals: await d.store.approvals(draft.id),
    });
    if (!verdict.ok) return this.deny(verdict.code, cmd.draftId);

    const receipt = await d.bank.executePayment(draft.id, idemKey);
    await d.store.recordExecution({ draftId: draft.id, amountMinor: draft.amountMinor, ibanHash: draft.ibanHash, scope, idempotencyKey: idemKey, status: receipt.status, externalRef: receipt.externalRef, heldReason: null, now });
    await d.audit.append({
      actor: { kind: 'system', id: 'payment-exec' },
      action: 'payment.execute.done',
      meta: { draft_id: draft.id, result: receipt.status, reused: receipt.reused },
    });
    return { ok: true, externalRef: receipt.externalRef, status: receipt.status, reused: receipt.reused };
  }

  /** Kompensacja: pending -> anulowanie, wykonana -> szkic zwrotu (patrz konektor). */
  async compensate(externalRef: string): Promise<{ via: string }> {
    const r = await this.d.bank.compensate(externalRef);
    await this.d.audit.append({
      actor: { kind: 'system', id: 'payment-exec' },
      action: 'payment.execute.compensated',
      meta: { result: r.via },
    });
    return r;
  }

  private key(draft: PaymentDraftView): string {
    return createHash('sha256').update(`exec|${draft.id}|${draft.amountMinor.toString()}`).digest('hex');
  }
}

/** Implementacja w pamieci (testy i sandbox). */
export class InMemoryPaymentExecStore implements PaymentExecStore {
  readonly drafts = new Map<string, PaymentDraftView>();
  readonly approvalRows = new Map<string, Approval[]>();
  readonly limitRows = new Map<string, PaymentLimits>();
  readonly beneficiaries = new Set<string>();
  readonly executions: Array<Parameters<PaymentExecStore['recordExecution']>[0]> = [];
  async getDraft(id: string) { return this.drafts.get(id) ?? null; }
  async approvals(id: string) { return this.approvalRows.get(id) ?? []; }
  async limits(scope: string) { return this.limitRows.get(scope) ?? null; }
  async isKnownBeneficiary(h: string) { return this.beneficiaries.has(h); }
  private active(): typeof this.executions {
    return this.executions.filter((e) => e.status === 'pending' || e.status === 'executed');
  }
  private sameDay(a: Date, b: Date): boolean {
    const f = (x: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(x);
    return f(a) === f(b);
  }
  async spentToday(scope: string, now: Date) {
    return this.active().filter((e) => e.scope === scope && this.sameDay(e.now, now)).reduce((s, e) => s + e.amountMinor, 0n);
  }
  async spentTodayToBeneficiary(h: string, now: Date) {
    return this.active().filter((e) => e.ibanHash === h && this.sameDay(e.now, now)).reduce((s, e) => s + e.amountMinor, 0n);
  }
  async findExecutionByKey(key: string) {
    const e = this.active().find((x) => x.idempotencyKey === key);
    return e === undefined ? null : { externalRef: e.externalRef ?? '', status: e.status };
  }
  async recordExecution(r: Parameters<PaymentExecStore['recordExecution']>[0]) { this.executions.push(r); }
}
