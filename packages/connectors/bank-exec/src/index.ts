import { createHash } from 'node:crypto';
import { assertMode, type Connector, type ModeGates } from '@acos/connector-sdk';
import { isNightWarsaw } from './night.js';

export * from './night.js';
export * from './iban.js';
export * from './psd2-types.js';
export * from './berlin-group.js';
export * from './polish-api.js';
export * from './psd2-connector.js';
export { connectorManifest } from './manifest.js';

/** Metadane kompensacji: oczekujaca platnosc anulujemy, wykonana cofamy szkicem zwrotu. */
export const COMPENSATED_BY_CANCEL = 'cancel_payment' as const;
export const COMPENSATED_BY_REFUND = 'refund_payment_draft' as const;

export type BankExecErrorCode = 'NIGHT_QUIET' | 'UNKNOWN_DRAFT' | 'NOT_CANCELLABLE';

export class BankExecError extends Error {
  constructor(
    readonly code: BankExecErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'BankExecError';
  }
}

export interface ExecuteReceipt {
  externalRef: string;
  status: 'pending' | 'executed';
  /** true, gdy ten sam klucz idempotencji zwrocil istniejaca realizacje (brak drugiego przelewu). */
  reused: boolean;
}

export type CompensationResult = { via: typeof COMPENSATED_BY_CANCEL } | { via: typeof COMPENSATED_BY_REFUND; refundDraftRef: string };

/**
 * Port wykonania platnosci. Wolany WYLACZNIE przez handler `cmd.payment.execute` w core
 * (egzekwowane testem statycznym). Szkic musi istniec (utworzony przez bank-draft).
 */
export interface BankExecPort {
  executePayment(draftId: string, idempotencyKey: string): Promise<ExecuteReceipt>;
  /** Pending: anulowanie. Wykonana: szkic zwrotu do recznej akceptacji. */
  compensate(externalRef: string): Promise<CompensationResult>;
}

export function executionIdempotencyKey(draftId: string, amountMinor: bigint): string {
  return createHash('sha256').update(`exec|${draftId}|${amountMinor.toString()}`).digest('hex');
}

interface Execution {
  draftId: string;
  state: 'pending' | 'executed' | 'cancelled' | 'refunded';
}

/** Sandbox w pamieci: tryb execute wymaga jawnej bramki; wlasny guard ciszy nocnej niezalezny od policy. */
export class FakeBankExecConnector implements Connector, BankExecPort {
  readonly name = 'bank-exec';
  readonly direction = 'out' as const;
  readonly mode = 'execute' as const;
  readonly executions = new Map<string, Execution>();
  readonly knownDrafts = new Set<string>();
  /** Liczba realnych wywolan banku (po deduplikacji idempotencji). */
  executedCount = 0;
  private readonly byKey = new Map<string, string>();
  private seq = 0;

  constructor(
    gates: ModeGates,
    // eslint-disable-next-line no-restricted-syntax -- domyslny zegar systemowy; testy wstrzykuja wlasny
    private readonly clock: { now(): Date } = { now: () => new Date() },
    /** settle: 'pending' zostawia platnosc oczekujaca (np. realizacja po sesji Elixir). */
    private readonly settle: 'pending' | 'executed' = 'executed',
  ) {
    assertMode(this.direction, this.mode, gates);
  }

  registerDraft(draftId: string): void {
    this.knownDrafts.add(draftId);
  }

  async executePayment(draftId: string, idempotencyKey: string): Promise<ExecuteReceipt> {
    if (isNightWarsaw(this.clock.now())) throw new BankExecError('NIGHT_QUIET', 'cisza nocna 19:00-06:55');
    const prior = this.byKey.get(idempotencyKey);
    if (prior !== undefined) {
      const ex = this.executions.get(prior);
      if (ex !== undefined && ex.state !== 'cancelled') {
        return { externalRef: prior, status: ex.state === 'pending' ? 'pending' : 'executed', reused: true };
      }
    }
    if (!this.knownDrafts.has(draftId)) throw new BankExecError('UNKNOWN_DRAFT');
    const externalRef = `pay-${++this.seq}`;
    this.executions.set(externalRef, { draftId, state: this.settle });
    this.byKey.set(idempotencyKey, externalRef);
    this.executedCount += 1;
    return { externalRef, status: this.settle, reused: false };
  }

  async compensate(externalRef: string): Promise<CompensationResult> {
    const ex = this.executions.get(externalRef);
    if (ex === undefined) throw new BankExecError('UNKNOWN_DRAFT');
    if (ex.state === 'pending') {
      ex.state = 'cancelled';
      return { via: COMPENSATED_BY_CANCEL };
    }
    if (ex.state === 'executed') {
      ex.state = 'refunded';
      return { via: COMPENSATED_BY_REFUND, refundDraftRef: `refund-${externalRef}` };
    }
    throw new BankExecError('NOT_CANCELLABLE');
  }
}
