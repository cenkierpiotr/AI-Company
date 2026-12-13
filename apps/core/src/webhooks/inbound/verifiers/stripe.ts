import type { SignatureVerifier, VerifyResult, WebhookHeaders } from './types.js';
import { bodyHashId, header, hmacHex, safeEqual } from './util.js';

export const STRIPE_TOLERANCE_SEC = 300;

/**
 * Stripe: `Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>]`; podpisane `${t}.${body}`, HMAC-SHA256 sekretem endpointu.
 * Źródło: https://docs.stripe.com/webhooks#verify-manually (do weryfikacji na żywo).
 */
export class StripeVerifier implements SignatureVerifier {
  constructor(private readonly secret: string, private readonly toleranceSec = STRIPE_TOLERANCE_SEC) {}

  verify(headers: WebhookHeaders, rawBody: Buffer, now: Date): VerifyResult {
    const raw = header(headers, 'stripe-signature');
    if (!raw) return { ok: false, reason: 'missing_signature' };
    let t: string | undefined;
    const sigs: string[] = [];
    for (const part of raw.split(',')) {
      const i = part.indexOf('=');
      if (i < 0) continue;
      const k = part.slice(0, i).trim();
      const v = part.slice(i + 1).trim();
      if (k === 't') t = v;
      else if (k === 'v1') sigs.push(v.toLowerCase());
    }
    if (!t || !/^\d{1,12}$/.test(t) || sigs.length === 0) return { ok: false, reason: 'malformed_signature' };
    const expected = hmacHex('sha256', this.secret, `${t}.${rawBody.toString('utf8')}`);
    if (!sigs.some((s) => safeEqual(s, expected))) return { ok: false, reason: 'bad_signature' };
    const ts = Number(t);
    if (Math.abs(Math.floor(now.getTime() / 1000) - ts) > this.toleranceSec) {
      return { ok: false, reason: 'timestamp_out_of_tolerance' };
    }
    let eventId = bodyHashId(rawBody);
    let eventType: string | undefined;
    try {
      const j = JSON.parse(rawBody.toString('utf8')) as { id?: unknown; type?: unknown };
      if (typeof j.id === 'string') eventId = j.id;
      if (typeof j.type === 'string') eventType = j.type;
    } catch {
      /* ciało nie-JSON: podpis poprawny, id ze skrótu */
    }
    return { ok: true, eventId, eventType, timestamp: new Date(ts * 1000) };
  }
}
