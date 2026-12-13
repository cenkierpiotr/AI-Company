import type { SignatureVerifier, VerifyResult, WebhookHeaders } from './types.js';
import { bodyHashId, header, hmacHex, safeEqual } from './util.js';

export interface HmacVerifierOptions {
  secret: string;
  signatureHeader: string;
  /** Prefiks wartości nagłówka, np. `sha256=`. */
  prefix?: string;
  algorithm?: 'sha256' | 'sha1';
  eventIdHeader?: string;
  eventTypeHeader?: string;
}

/** Generyczny HMAC nad surowym ciałem, podpis hex w nagłówku. */
export class HmacVerifier implements SignatureVerifier {
  constructor(private readonly o: HmacVerifierOptions) {}

  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const raw = header(headers, this.o.signatureHeader);
    if (!raw) return { ok: false, reason: 'missing_signature' };
    const prefix = this.o.prefix ?? '';
    if (prefix && !raw.startsWith(prefix)) return { ok: false, reason: 'malformed_signature' };
    const got = raw.slice(prefix.length).trim().toLowerCase();
    const expected = hmacHex(this.o.algorithm ?? 'sha256', this.o.secret, rawBody);
    if (!safeEqual(got, expected)) return { ok: false, reason: 'bad_signature' };
    return {
      ok: true,
      eventId: (this.o.eventIdHeader && header(headers, this.o.eventIdHeader)) || bodyHashId(rawBody),
      eventType: this.o.eventTypeHeader ? header(headers, this.o.eventTypeHeader) : undefined,
    };
  }
}

/** GitHub-style: `X-Hub-Signature-256: sha256=<hex>`, id z `X-GitHub-Delivery`. */
export function githubVerifier(secret: string): HmacVerifier {
  return new HmacVerifier({
    secret,
    signatureHeader: 'x-hub-signature-256',
    prefix: 'sha256=',
    eventIdHeader: 'x-github-delivery',
    eventTypeHeader: 'x-github-event',
  });
}
