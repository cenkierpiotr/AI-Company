// W47 Task 8: konektor e-Deklaracje (US). Tryb `draft`: adapter FAKE (sandbox), bez realnej wysylki do KAS.
// Skladanie szkicu jest idempotentne (ten sam okres i tresc = ten sam szkic). Zlozenie (`submit`) wymaga
// zatwierdzenia czlowieka (approvedBy); bez niego konektor odmawia, niezaleznie od warstwy wyzej.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { assertMode, type Connector } from '@acos/connector-sdk';

export type EdeklaracjaErrorCode = 'NOT_APPROVED' | 'UNKNOWN_DRAFT' | 'INVALID_PAYLOAD' | 'INVALID_PERIOD';

export class EdeklaracjaError extends Error {
  constructor(
    readonly code: EdeklaracjaErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'EdeklaracjaError';
  }
}

/** Dane zbiorcze e-deklaracji: formularz z listy dozwolonych i kwota zbiorcza z ksiag. */
export const EdeklaracjaPayloadSchema = z.strictObject({
  form: z.enum(['VAT-UE', 'PIT-4R', 'CIT-8']),
  totalMinor: z.number().int(),
});
export type EdeklaracjaPayload = z.infer<typeof EdeklaracjaPayloadSchema>;

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface EdeklaracjaDraft {
  draftId: string;
  period: string;
  entryCount: number;
  payloadSha256: string;
  reused: boolean;
}

export interface EdeklaracjaReceipt {
  draftId: string;
  /** Numer referencyjny (w FAKE: syntetyczny, deterministyczny). */
  receiptRef: string;
  reused: boolean;
}

export interface EdeklaracjaPort {
  prepareFiling(period: string, payload: unknown): Promise<EdeklaracjaDraft>;
  submit(draftId: string, approvedBy: string | null): Promise<EdeklaracjaReceipt>;
}

export const canonicalJson = (v: unknown): string => JSON.stringify(v);

/** Konektor `out`, tryb `draft`. Adapter fake w pamieci (zero sieci). */
export class FakeEdeklaracjaConnector implements Connector, EdeklaracjaPort {
  readonly name = 'edeklaracje';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly drafts = new Map<string, { period: string; payload: EdeklaracjaPayload; payloadSha256: string }>();
  readonly receipts = new Map<string, EdeklaracjaReceipt>();
  /** Liczba realnych "zlozen" (test: bez approval = 0). */
  submitCalls = 0;

  constructor() {
    assertMode(this.direction, this.mode);
  }

  async prepareFiling(period: string, payload: unknown): Promise<EdeklaracjaDraft> {
    if (!PERIOD_RE.test(period)) throw new EdeklaracjaError('INVALID_PERIOD', 'okres RRRR-MM');
    const parsed = EdeklaracjaPayloadSchema.safeParse(payload);
    if (!parsed.success) throw new EdeklaracjaError('INVALID_PAYLOAD', 'payload EDEKL niezgodny ze schematem');
    const payloadSha256 = createHash('sha256').update(canonicalJson(parsed.data)).digest('hex');
    const draftId = `edeklaracje-${createHash('sha256').update(`${period}|${payloadSha256}`).digest('hex').slice(0, 16)}`;
    const reused = this.drafts.has(draftId);
    if (!reused) this.drafts.set(draftId, { period, payload: parsed.data, payloadSha256 });
    return { draftId, period, entryCount: 1, payloadSha256, reused };
  }

  async submit(draftId: string, approvedBy: string | null): Promise<EdeklaracjaReceipt> {
    if (approvedBy === null || approvedBy.length === 0) throw new EdeklaracjaError('NOT_APPROVED');
    const d = this.drafts.get(draftId);
    if (!d) throw new EdeklaracjaError('UNKNOWN_DRAFT');
    const prior = this.receipts.get(draftId);
    if (prior) return { ...prior, reused: true };
    this.submitCalls += 1;
    const r: EdeklaracjaReceipt = { draftId, receiptRef: `FAKE-EDEKL-${d.payloadSha256.slice(0, 10)}`, reused: false };
    this.receipts.set(draftId, r);
    return r;
  }
}

export * from "./gate.js";
export * from "./http-connector.js";
export { connectorManifest } from "./manifest.js";
