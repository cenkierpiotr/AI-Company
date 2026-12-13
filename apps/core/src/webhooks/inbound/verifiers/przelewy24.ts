import { createHash } from 'node:crypto';
import type { SignatureVerifier, VerifyResult, WebhookHeaders } from './types.js';
import { safeEqual } from './util.js';

/**
 * Przelewy24 (urlStatus): podpis w polu `sign` ciała JSON = SHA-384 z JSON-a
 * {merchantId,posId,sessionId,amount,originAmount,currency,orderId,methodId,statement,crc}
 * (kolejność jak w dokumentacji, bez escapowania `/` i unicode).
 * Źródło: https://developers.przelewy24.pl/ (do weryfikacji na żywo).
 */
export class Przelewy24Verifier implements SignatureVerifier {
  constructor(private readonly crc: string) {}

  verify(_headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    let j: Record<string, unknown>;
    try {
      j = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
    } catch {
      return { ok: false, reason: 'malformed_body' };
    }
    if (!j || typeof j !== 'object') return { ok: false, reason: 'malformed_body' };
    const sign = j['sign'];
    if (typeof sign !== 'string' || sign.length === 0) return { ok: false, reason: 'missing_signature' };
    const payload = JSON.stringify({
      merchantId: j['merchantId'],
      posId: j['posId'],
      sessionId: j['sessionId'],
      amount: j['amount'],
      originAmount: j['originAmount'],
      currency: j['currency'],
      orderId: j['orderId'],
      methodId: j['methodId'],
      statement: j['statement'],
      crc: this.crc,
    });
    const expected = createHash('sha384').update(payload).digest('hex');
    if (!safeEqual(sign.toLowerCase(), expected)) return { ok: false, reason: 'bad_signature' };
    const eventId = `${String(j['sessionId'])}:${String(j['orderId'])}`;
    return { ok: true, eventId, eventType: 'transaction.status' };
  }
}
