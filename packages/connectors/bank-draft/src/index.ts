import { createHash } from 'node:crypto';
import { assertMode, type Connector } from '@acos/connector-sdk';

/** Metadane kompensacji: szkic platnosci cofa sie wylacznie przez anulowanie. */
export * from './pain001.js';
export * from './iban.js';
export { connectorManifest } from './manifest.js';

export const COMPENSATED_BY = 'cancel_payment_draft' as const;

export interface BankDraftRequest {
  invoiceId: string;
  /** Kwota netto na rachunek kontrahenta, w groszach (PLN). */
  amountMinor: bigint;
  /** Numer rachunku (26 cyfr). Dana wrazliwa: nie trafia do logow ani audytu. */
  iban: string;
  /** Wariant MPP: VAT osobno, na rachunek VAT. */
  vat?: { amountMinor: bigint; iban: string };
  idempotencyKey: string;
}

export interface BankDraftReceipt {
  externalRef: string;
  /** true, gdy ten sam klucz idempotencji zwrocil istniejacy szkic. */
  reused: boolean;
}

/**
 * Port szkicu platnosci. Celowo BEZ metody wysylki/wykonania: konektor potrafi tylko zlozyc szkic
 * (do recznej akceptacji w bankowosci) i go anulowac. Tryb execute nie istnieje w M3.
 */
export interface BankDraftPort {
  createDraft(req: BankDraftRequest): Promise<BankDraftReceipt>;
  cancelDraft(externalRef: string): Promise<void>;
}

export function paymentIdempotencyKey(invoiceId: string, amountMinor: bigint, iban: string): string {
  return createHash('sha256').update(`${invoiceId}|${amountMinor.toString()}|${iban.replace(/\s/g, '')}`).digest('hex');
}

/** Konektor `out`, tryb `draft`. Implementacja w pamieci (brak realnego banku w M3). */
export class FakeBankDraftConnector implements Connector, BankDraftPort {
  readonly name = 'bank-draft';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly compensatedBy = COMPENSATED_BY;
  readonly drafts = new Map<string, { req: BankDraftRequest; cancelled: boolean }>();
  private readonly byKey = new Map<string, string>();
  private seq = 0;

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async createDraft(req: BankDraftRequest): Promise<BankDraftReceipt> {
    const existing = this.byKey.get(req.idempotencyKey);
    if (existing !== undefined && this.drafts.get(existing)?.cancelled === false) {
      return { externalRef: existing, reused: true };
    }
    const externalRef = `draft-${++this.seq}`;
    this.drafts.set(externalRef, { req, cancelled: false });
    this.byKey.set(req.idempotencyKey, externalRef);
    return { externalRef, reused: false };
  }

  async cancelDraft(externalRef: string): Promise<void> {
    const d = this.drafts.get(externalRef);
    if (d === undefined) throw new Error('nieznany szkic platnosci');
    d.cancelled = true;
  }
}
