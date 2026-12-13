// W47 Task 8: konektor ZUS DRA (skladki). Tryb `draft`: adapter FAKE (sandbox), bez realnej wysylki do ZUS.
// Skladanie szkicu jest idempotentne (ten sam okres i tresc = ten sam szkic). Zlozenie (`submit`) wymaga
// zatwierdzenia czlowieka (approvedBy); bez niego konektor odmawia, niezaleznie od warstwy wyzej.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assertMode, type Connector } from '@acos/connector-sdk';

export type ZusErrorCode = 'NOT_APPROVED' | 'UNKNOWN_DRAFT' | 'INVALID_PAYLOAD' | 'INVALID_PERIOD';

export class ZusError extends Error {
  constructor(
    readonly code: ZusErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ZusError';
  }
}

/** Dane zbiorcze deklaracji DRA: tylko agregaty (liczba ubezpieczonych i suma skladek), zero danych osobowych. */
export const ZusPayloadSchema = z.strictObject({
  insuredCount: z.number().int().min(0).max(100000),
  contributionsMinor: z.number().int().min(0),
});
export type ZusPayload = z.infer<typeof ZusPayloadSchema>;

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface ZusDraft {
  draftId: string;
  period: string;
  entryCount: number;
  payloadSha256: string;
  reused: boolean;
}

export interface ZusReceipt {
  draftId: string;
  /** Numer referencyjny (w FAKE: syntetyczny, deterministyczny). */
  receiptRef: string;
  reused: boolean;
}

export interface ZusPort {
  prepareFiling(period: string, payload: unknown): Promise<ZusDraft>;
  submit(draftId: string, approvedBy: string | null): Promise<ZusReceipt>;
}

export const canonicalJson = (v: unknown): string => JSON.stringify(v);

/** Konektor `out`, tryb `draft`. Adapter fake w pamieci (zero sieci). */
export class FakeZusConnector implements Connector, ZusPort {
  readonly name = 'zus';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly drafts = new Map<string, { period: string; payload: ZusPayload; payloadSha256: string }>();
  readonly receipts = new Map<string, ZusReceipt>();
  /** Liczba realnych "zlozen" (test: bez approval = 0). */
  submitCalls = 0;

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async prepareFiling(period: string, payload: unknown): Promise<ZusDraft> {
    if (!PERIOD_RE.test(period)) throw new ZusError('INVALID_PERIOD', 'okres RRRR-MM');
    const parsed = ZusPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new ZusError('INVALID_PAYLOAD', 'payload ZUS niezgodny ze schematem');
    const payloadSha256 = createHash('sha256').update(canonicalJson(parsed.data)).digest('hex');
    const draftId = `zus-${createHash('sha256').update(`${period}|${payloadSha256}`).digest('hex').slice(0, 16)}`;
    const reused = this.drafts.has(draftId);
    if (!reused) this.drafts.set(draftId, { period, payload: parsed.data, payloadSha256 });
    return { draftId, period, entryCount: parsed.data.insuredCount, payloadSha256, reused };
  }

  async submit(draftId: string, approvedBy: string | null): Promise<ZusReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new ZusError('NOT_APPROVED');
    const d = this.drafts.get(draftId);
    if (!d) throw new ZusError('UNKNOWN_DRAFT');
    const prior = this.receipts.get(draftId);
    if (prior) return { ...prior, reused: true };
    this.submitCalls += 1;
    const r: ZusReceipt = { draftId, receiptRef: `FAKE-ZUS-${d.payloadSha256.slice(0, 10)}`, reused: false };
    this.receipts.set(draftId, r);
    return r;
  }
}

export * from './kedu.js';
export * from './file-connector.js';
export * from './manifest.js';
