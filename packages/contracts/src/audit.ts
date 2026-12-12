import type { ActorKind } from './subjects.js';

// Wpis audytu: wyłącznie metadane (bez PII). Prawdziwa implementacja (łańcuch hashy)
// to PgAuditSink w apps/core/src/audit (M0-T09); testy jednostkowe używają FakeAuditSink.
export interface AuditEntry {
  actor: { kind: ActorKind; id: string };
  action: string;
  meta?: Record<string, unknown>;
  // Treść mogąca zawierać PII: trafia do audytu wyłącznie jako HMAC (payload_hash), nigdy jawnie.
  payload?: unknown;
  // UUID wiersza pii_vault z treścią zaszyfrowaną kluczem osoby (crypto-shredding).
  piiRef?: string;
}

export interface AuditSink {
  // opts.tx: klient transakcji wywołującego (np. pg PoolClient); wpis dołącza do jego transakcji.
  append(entry: AuditEntry, opts?: { tx?: unknown }): Promise<void>;
}
