import type { AuditEntry, AuditSink, Clock } from '@acos/contracts';
import type { SecretStore } from '@acos/crypto';
import { AUDIT_KEY_NAME, GENESIS_HASH, computeEntryHash, computePayloadHash, formatTs } from './hash.js';
import { isUuid, validateMeta } from './meta.js';
import type { AuditClient, AuditPool } from './pool.js';

export interface PgAuditSinkDeps {
  pool: AuditPool;
  secrets: SecretStore;
  clock: Clock;
  keyName?: string;
}

export interface AppendedRecord {
  seq: number;
  entryHash: string;
}

// Prawdziwa implementacja AuditSink: łańcuch hashy w audit_log, głowa w audit_head
// blokowana SELECT ... FOR UPDATE (dopisywanie jest serializowane).
export class PgAuditSink implements AuditSink {
  constructor(private readonly deps: PgAuditSinkDeps) {}

  async append(entry: AuditEntry, opts?: { tx?: unknown }): Promise<void> {
    await this.appendChained(entry, opts?.tx as AuditClient | undefined);
  }

  // tx: gdy podany, wpis trafia do transakcji wywołującego (bez własnego BEGIN/COMMIT/release).
  async appendChained(entry: AuditEntry, tx?: AuditClient): Promise<AppendedRecord> {
    if (!isUuid(entry.actor.id)) throw new Error(`Aktor audytu musi mieć identyfikator UUID, otrzymano "${entry.actor.id}".`);
    if (entry.piiRef !== undefined && !isUuid(entry.piiRef)) throw new Error('piiRef musi być UUID wiersza pii_vault.');
    const meta = validateMeta(entry.meta);
    const key = await this.deps.secrets.get(this.deps.keyName ?? AUDIT_KEY_NAME);
    const payloadHash = computePayloadHash(key, entry.payload);
    const ts = formatTs(this.deps.clock.now());
    const piiRef = entry.piiRef ?? null;

    const client = tx ?? (await this.deps.pool.connect());
    const own = tx === undefined;
    try {
      if (own) await client.query('BEGIN');
      const head = (await client.query('SELECT last_hash, seq FROM audit_head WHERE id = 1 FOR UPDATE')).rows[0] as
        | { last_hash: string; seq: string | number }
        | undefined;
      const prevHash = head?.last_hash ?? GENESIS_HASH;
      const seq = Number(head?.seq ?? 0) + 1;
      const entryHash = computeEntryHash({
        prevHash, payloadHash, actor: entry.actor.id, actorKind: entry.actor.kind,
        action: entry.action, piiRef, meta, ts,
      });
      await client.query(
        `INSERT INTO audit_log (seq, prev_hash, entry_hash, actor, actor_kind, action, meta, pii_ref, payload_hash, ts)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
        [seq, prevHash, entryHash, entry.actor.id, entry.actor.kind, entry.action, JSON.stringify(meta), piiRef, payloadHash, ts],
      );
      await client.query('UPDATE audit_head SET last_hash = $1, seq = $2 WHERE id = 1', [entryHash, seq]);
      if (own) await client.query('COMMIT');
      return { seq, entryHash };
    } catch (e) {
      if (own) await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      if (own) client.release();
    }
  }
}
