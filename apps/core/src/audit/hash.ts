import type { ActorKind } from '@acos/contracts';
import { createHash, createHmac } from 'node:crypto';
import { canonicalize } from './canonical.js';

export const AUDIT_KEY_NAME = 'audit-hmac-key';
export const GENESIS_HASH = '0'.repeat(64);

/** Czas w UTC z milisekundami, np. 2026-11-30T10:00:00.123Z. */
export const formatTs = (d: Date): string => d.toISOString();

/** HMAC-SHA256 kluczem audytu (nie goły SHA-256: małe przestrzenie PII dałoby się odwrócić słownikiem). */
export function computePayloadHash(key: Buffer, payload: unknown): string {
  return createHmac('sha256', key).update(canonicalize(payload ?? null)).digest('hex');
}

export interface EntryHashInput {
  prevHash: string;
  payloadHash: string;
  actor: string;
  actorKind: ActorKind;
  action: string;
  piiRef: string | null;
  meta: Record<string, unknown>;
  ts: string;
}

// entry_hash = sha256(prev_hash + payload_hash + canonical(pola wpisu) + ts).
// Pola wpisu (actor, actor_kind, action, pii_ref, meta) są w całości pod hashem, żeby zmiana
// dowolnej kolumny była wykrywalna.
export function computeEntryHash(i: EntryHashInput): string {
  const body = canonicalize({
    action: i.action,
    actor: i.actor,
    actor_kind: i.actorKind,
    meta: i.meta,
    pii_ref: i.piiRef,
  });
  return createHash('sha256').update(i.prevHash + i.payloadHash + body + i.ts).digest('hex');
}
