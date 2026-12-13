// Interfejs weryfikatora podpisu webhooka przychodzącego (K2). K15/K16/K20/K21 używają go bez znajomości implementacji.

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export type VerifyFailureReason =
  | 'missing_signature'
  | 'malformed_signature'
  | 'bad_signature'
  | 'timestamp_out_of_tolerance'
  | 'malformed_body'
  | 'unsupported_algorithm';

export type VerifyResult =
  | {
      ok: true;
      /** Identyfikator zdarzenia u dostawcy (do idempotencji); gdy brak, wyprowadzany z skrótu ciała. */
      eventId: string;
      eventType?: string;
      /** Znacznik czasu zdarzenia z podpisu, jeśli dostawca go podaje. */
      timestamp?: Date;
    }
  | { ok: false; reason: VerifyFailureReason };

export interface SignatureVerifier {
  /** `rawBody` to bajty dokładnie jak odebrane (bez ponownej serializacji). Nigdy nie rzuca przy złym podpisie. */
  verify(headers: WebhookHeaders, rawBody: Buffer, now: Date): VerifyResult;
}

/** Zdarzenie po weryfikacji. Treść jest nieufna (untrusted): nie trafia do promptu agenta bez guardrails. */
export interface VerifiedEvent {
  route: string;
  eventId: string;
  eventType?: string;
  receivedAt: Date;
  rawBody: Buffer;
  untrusted: true;
}
