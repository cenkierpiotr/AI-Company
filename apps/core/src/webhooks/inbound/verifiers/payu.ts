import { createHash } from 'node:crypto';
import type { SignatureVerifier, VerifyResult, WebhookHeaders } from './types.js';
import { bodyHashId, header, safeEqual } from './util.js';

const ALGOS: Record<string, string> = { md5: 'md5', 'sha-1': 'sha1', sha1: 'sha1', 'sha-256': 'sha256', sha256: 'sha256' };

/**
 * PayU: `OpenPayU-Signature: sender=checkout;signature=<hex>;algorithm=MD5;content=DOCUMENT`;
 * signature = skrót(ciało + second_key). Źródło: https://developers.payu.com/europe/docs/get-started/integration-overview/notifications/
 * (do weryfikacji na żywo). Domyślnie dozwolone SHA-256 i SHA-1; MD5 tylko gdy `allowMd5`.
 */
export class PayuVerifier implements SignatureVerifier {
  constructor(private readonly secondKey: string, private readonly allowMd5 = false) {}

  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const raw = header(headers, 'openpayu-signature');
    if (!raw) return { ok: false, reason: 'missing_signature' };
    const kv = new Map<string, string>();
    for (const part of raw.split(';')) {
      const i = part.indexOf('=');
      if (i > 0) kv.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
    }
    const sig = kv.get('signature');
    if (!sig) return { ok: false, reason: 'malformed_signature' };
    const algo = ALGOS[(kv.get('algorithm') ?? 'md5').toLowerCase()];
    if (!algo || (algo === 'md5' && !this.allowMd5)) return { ok: false, reason: 'unsupported_algorithm' };
    const expected = createHash(algo).update(rawBody).update(this.secondKey).digest('hex');
    if (!safeEqual(sig.toLowerCase(), expected)) return { ok: false, reason: 'bad_signature' };
    let eventId = bodyHashId(rawBody);
    let eventType: string | undefined;
    try {
      const j = JSON.parse(rawBody.toString('utf8')) as { order?: { orderId?: unknown; status?: unknown } };
      if (typeof j.order?.orderId === 'string') {
        eventId = `${j.order.orderId}:${typeof j.order.status === 'string' ? j.order.status : ''}`;
      }
      if (typeof j.order?.status === 'string') eventType = `order.${j.order.status}`;
    } catch {
      /* ciało nie-JSON */
    }
    return { ok: true, eventId, eventType };
  }
}
