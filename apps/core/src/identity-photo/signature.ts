import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Clock } from '@acos/contracts';

// Nazwa naglowka podpisu webhooka Omniusa i sekretu w SecretStore.
export const NEXUS_SIGNATURE_HEADER = 'x-nexus-signature';
export const NEXUS_TIMESTAMP_HEADER = 'x-nexus-timestamp';
export const WEBHOOK_TOLERANCE_SEC = 300;
export const ENGINE_SECRET_NAME = 'ENGINE_WEBHOOK_SECRET';

// HMAC-SHA256 (hex) nad surowym ciagiem body. Akceptuje wartosc "sha256=<hex>" lub sam hex.
export function signBody(secret: string | Buffer, rawBody: string): string {
  return createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

export function verifyNexusSignature(secret: string | Buffer, rawBody: string, header: string | undefined): boolean {
  if (!header) return false;
  const provided = header.startsWith('sha256=') ? header.slice(7) : header;
  if (!/^[0-9a-f]{64}$/i.test(provided)) return false;
  const expected = Buffer.from(signBody(secret, rawBody), 'hex');
  const got = Buffer.from(provided, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected);
}

// Nowy format (I-04): HMAC-SHA256 (hex) nad `${timestamp}.${rawBody}`, timestamp = sekundy epoch w naglowku x-nexus-timestamp.
export function signBodyWithTimestamp(secret: string | Buffer, timestamp: string, rawBody: string): string {
  return signBody(secret, `${timestamp}.${rawBody}`);
}

export type NexusVerdict =
  | { ok: true; format: 'timestamped' | 'legacy' }
  | { ok: false; reasonCode: 'signature_missing' | 'signature_invalid' | 'timestamp_invalid' | 'timestamp_stale' | 'timestamp_required' };

export function verifyNexusWebhook(o: {
  secret: string | Buffer;
  rawBody: string;
  signatureHeader: string | undefined;
  timestampHeader: string | undefined;
  clock: Clock;
  requireTimestamp: boolean;
  toleranceSec?: number;
}): NexusVerdict {
  if (!o.signatureHeader) return { ok: false, reasonCode: 'signature_missing' };
  if (o.timestampHeader === undefined) {
    if (o.requireTimestamp) return { ok: false, reasonCode: 'timestamp_required' };
    return verifyNexusSignature(o.secret, o.rawBody, o.signatureHeader) ? { ok: true, format: 'legacy' } : { ok: false, reasonCode: 'signature_invalid' };
  }
  // Obecny naglowek timestamp wymusza nowy format (brak downgrade do starego).
  if (!/^\d{1,12}$/.test(o.timestampHeader)) return { ok: false, reasonCode: 'timestamp_invalid' };
  const skew = Math.abs(o.clock.nowMs() - Number(o.timestampHeader) * 1000);
  if (skew > (o.toleranceSec ?? WEBHOOK_TOLERANCE_SEC) * 1000) return { ok: false, reasonCode: 'timestamp_stale' };
  const provided = o.signatureHeader.startsWith('sha256=') ? o.signatureHeader.slice(7) : o.signatureHeader;
  if (!/^[0-9a-f]{64}$/i.test(provided)) return { ok: false, reasonCode: 'signature_invalid' };
  const expected = Buffer.from(signBodyWithTimestamp(o.secret, o.timestampHeader, o.rawBody), 'hex');
  const got = Buffer.from(provided, 'hex');
  return got.length === expected.length && timingSafeEqual(got, expected) ? { ok: true, format: 'timestamped' } : { ok: false, reasonCode: 'signature_invalid' };
}
