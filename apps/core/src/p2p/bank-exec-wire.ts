// Audyt 2026-12-07 (luka 7): podlaczenie bank-exec w kompozycji core, WYLACZNIE w trybie draft + zatwierdzenie czlowieka.
// - flaga ACOS_BANK_EXEC_ENABLED=1 (domyslnie wylaczona; alias BANK_EXEC_ENABLED z fali 56),
// - bank to adapter na FakeBankExecConnector z settle='pending': platnosc nigdy nie przechodzi w 'executed', zadnego realnego przelewu,
// - wykonanie przechodzi przez PaymentExecHandler (kill-switch, cisza nocna, limity, cztery oczy, zatwierdzenia czlowieka z payment_approvals).
import { FakeBankExecConnector } from '@acos/connector-bank-exec';
import type { AuditSink, Clock } from '@acos/contracts';
import { DEFAULT_TWO_PERSON_THRESHOLD_MINOR, type FourEyesConfig } from '../policy/four-eyes.js';
import type { KillSwitchService } from '../safety/kill-switch.js';
import type { Queryable } from '../safety/counter-store.js';
import type { PaymentDraftView, PaymentExecDeps, PaymentExecStore } from './payment-exec.js';
import { PG_APPROVER_ROLE, PgPaymentExecStore } from './payment-exec-pg-store.js';

type Env = Record<string, string | undefined>;

/** Jedyna flaga wlaczajaca wykonanie platnosci (domyslnie wylaczona). */
export const isBankExecFlagOn = (env: Env): boolean => env['ACOS_BANK_EXEC_ENABLED'] === '1' || env['BANK_EXEC_ENABLED'] === '1';

/**
 * Dekorator magazynu: szkic istniejacy w bazie jest rejestrowany w konektorze (konektor wymaga znanego szkicu).
 * Dzieki temu adapter nie wywoluje banku (jedyna sciezka wykonania zostaje w payment-exec.ts).
 */
export function registerDraftsOnRead(store: PaymentExecStore, onDraft: (id: string) => void): PaymentExecStore {
  return {
    getDraft: async (id: string): Promise<PaymentDraftView | null> => {
      const d = await store.getDraft(id);
      if (d !== null) onDraft(d.id);
      return d;
    },
    approvals: (id) => store.approvals(id),
    limits: (s) => store.limits(s),
    isKnownBeneficiary: (h) => store.isKnownBeneficiary(h),
    spentToday: (s, n) => store.spentToday(s, n),
    spentTodayToBeneficiary: (h, n) => store.spentTodayToBeneficiary(h, n),
    findExecutionByKey: (k) => store.findExecutionByKey(k),
    recordExecution: (r) => store.recordExecution(r),
  };
}

export interface BankExecWire {
  db: Queryable;
  clock: Clock;
  env: Env;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  /** Testy podstawiaja magazyn w pamieci. */
  store?: PaymentExecStore;
  fourEyes?: FourEyesConfig;
}

/** undefined gdy flaga wylaczona; inaczej zaleznosci handlera w trybie draft (platnosci zostaja `pending`). */
export function buildBankExecDeps(w: BankExecWire): PaymentExecDeps | undefined {
  if (!isBankExecFlagOn(w.env)) return undefined;
  const connector = new FakeBankExecConnector({ executeAllowed: true }, w.clock, 'pending');
  const deps: PaymentExecDeps = {
    bank: connector,
    store: registerDraftsOnRead(w.store ?? new PgPaymentExecStore(w.db), (id) => connector.registerDraft(id)),
    killSwitch: w.killSwitch,
    audit: w.audit,
    clock: w.clock,
    fourEyes: w.fourEyes ?? { thresholdMinor: DEFAULT_TWO_PERSON_THRESHOLD_MINOR, authorizedRoles: [PG_APPROVER_ROLE] },
    executeEnabled: async () => isBankExecFlagOn(w.env),
  };
  return deps;
}
