import { createHmac, timingSafeEqual } from 'node:crypto';
import { SIGNATURE_TOLERANCE_SEC } from './types.js';

/** Sekret subskrypcji wyprowadzany z klucza glownego: nie trzeba go przechowywac. Pokazywany raz przy tworzeniu. */
export function deriveSecret(masterKey: string, subscriptionId: string): string {
  return `whsec_${createHmac('sha256', masterKey).update(`acos-webhook-v1:${subscriptionId}`).digest('hex')}`;
}

/** Podpis v1 = HMAC-SHA256(secret, `${timestamp}.${body}`); znacznik czasu w podpisie chroni przed replay. */
export function signPayload(secret: string, timestampSec: number, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestampSec}.${body}`).digest('hex')}`;
}

/** Weryfikacja po stronie odbiorcy (i w testach): stale-time compare, tolerancja czasu w obie strony. */
export function verifySignature(o: {
  secret: string;
  timestamp: string;
  signature: string;
  body: string;
  nowSec: number;
  toleranceSec?: number;
}): boolean {
  if (!/^\d{1,12}$/.test(o.timestamp)) return false;
  const ts = Number(o.timestamp);
  if (Math.abs(o.nowSec - ts) > (o.toleranceSec ?? SIGNATURE_TOLERANCE_SEC)) return false;
  const expected = Buffer.from(signPayload(o.secret, ts, o.body));
  const got = Buffer.from(o.signature);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
