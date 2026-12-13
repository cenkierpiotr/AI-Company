// W47 Task 8: konektor JPK_V7 (VAT). Tryb `draft`: adapter FAKE (sandbox), bez realnej wysylki do MF.
// Skladanie szkicu jest idempotentne (ten sam okres i tresc = ten sam szkic). Zlozenie (`submit`) wymaga
// zatwierdzenia czlowieka (approvedBy); bez niego konektor odmawia, niezaleznie od warstwy wyzej.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assertMode, type Connector } from '@acos/connector-sdk';

export type JpkErrorCode = 'NOT_APPROVED' | 'UNKNOWN_DRAFT' | 'INVALID_PAYLOAD' | 'INVALID_PERIOD';

export class JpkError extends Error {
  constructor(
    readonly code: JpkErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'JpkError';
  }
}

const Nip = z.string().regex(/^\d{10}$/);
/** Wiersz ewidencji VAT: wylacznie pola z ksiag (strict: nieznane pole = odrzucenie, nic nie wycieka do szkicu). */
export const JpkEntrySchema = z.strictObject({
  docNo: z.string().min(1).max(80),
  counterpartyNip: Nip,
  netMinor: z.number().int(),
  vatMinor: z.number().int(),
  side: z.enum(['sales', 'purchase']),
});
export const JpkPayloadSchema = z.strictObject({ entries: z.array(JpkEntrySchema).max(5000) });
export type JpkEntry = z.infer<typeof JpkEntrySchema>;
export type JpkPayload = z.infer<typeof JpkPayloadSchema>;

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface JpkDraft {
  draftId: string;
  period: string;
  entryCount: number;
  payloadSha256: string;
  reused: boolean;
}

export interface JpkReceipt {
  draftId: string;
  /** Numer referencyjny (w FAKE: syntetyczny, deterministyczny). */
  receiptRef: string;
  reused: boolean;
}

export interface JpkPort {
  prepareFiling(period: string, payload: unknown): Promise<JpkDraft>;
  submit(draftId: string, approvedBy: string | null): Promise<JpkReceipt>;
}

export const canonicalJson = (v: unknown): string => JSON.stringify(v);

/** Konektor `out`, tryb `draft`. Adapter fake w pamieci (zero sieci). */
export class FakeJpkConnector implements Connector, JpkPort {
  readonly name = 'jpk';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly drafts = new Map<string, { period: string; payload: JpkPayload; payloadSha256: string }>();
  readonly receipts = new Map<string, JpkReceipt>();
  /** Liczba realnych "zlozen" (test: bez approval = 0). */
  submitCalls = 0;

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async prepareFiling(period: string, payload: unknown): Promise<JpkDraft> {
    if (!PERIOD_RE.test(period)) throw new JpkError('INVALID_PERIOD', 'okres RRRR-MM');
    const parsed = JpkPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new JpkError('INVALID_PAYLOAD', 'payload JPK niezgodny ze schematem');
    const payloadSha256 = createHash('sha256').update(canonicalJson(parsed.data)).digest('hex');
    const draftId = `jpk-${createHash('sha256').update(`${period}|${payloadSha256}`).digest('hex').slice(0, 16)}`;
    const reused = this.drafts.has(draftId);
    if (!reused) this.drafts.set(draftId, { period, payload: parsed.data, payloadSha256 });
    return { draftId, period, entryCount: parsed.data.entries.length, payloadSha256, reused };
  }

  async submit(draftId: string, approvedBy: string | null): Promise<JpkReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new JpkError('NOT_APPROVED');
    const d = this.drafts.get(draftId);
    if (!d) throw new JpkError('UNKNOWN_DRAFT');
    const prior = this.receipts.get(draftId);
    if (prior) return { ...prior, reused: true };
    this.submitCalls += 1;
    const r: JpkReceipt = { draftId, receiptRef: `FAKE-JPK-${d.payloadSha256.slice(0, 10)}`, reused: false };
    this.receipts.set(draftId, r);
    return r;
  }
}

export * from "./v7m3.js";
export * from "./package.js";
export * from "./http-connector.js";
export { connectorManifest } from "./manifest.js";
