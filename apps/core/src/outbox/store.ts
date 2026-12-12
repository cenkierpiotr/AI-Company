import type { AuditPool } from '../audit/pool.js';

export interface OutboxRow {
  id: string;
  subject: string;
  envelope: Record<string, unknown>;
  attempts: number;
}

// Operacje w obrębie jednej transakcji z blokadą wierszy (FOR UPDATE SKIP LOCKED).
export interface OutboxTx {
  markPublished(id: string, at: Date): Promise<void>;
  markFailed(id: string, attempts: number, nextAttemptAt: Date, errorName: string): Promise<void>;
  markDead(id: string, attempts: number, at: Date, errorName: string): Promise<void>;
}

export interface OutboxStore {
  // Blokuje do `limit` wymagalnych rekordów, wykonuje fn w transakcji; wyjątek z fn = ROLLBACK.
  withBatch<T>(now: Date, limit: number, fn: (rows: OutboxRow[], tx: OutboxTx) => Promise<T>): Promise<T>;
}

// Implementacja Postgres (kompatybilna z pg.Pool).
export class PgOutboxStore implements OutboxStore {
  constructor(private readonly pool: AuditPool) {}

  async withBatch<T>(now: Date, limit: number, fn: (rows: OutboxRow[], tx: OutboxTx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT id, subject, envelope, attempts FROM outbox
          WHERE published_at IS NULL AND dead_at IS NULL AND next_attempt_at <= $1::timestamptz
          ORDER BY created_at, id
          LIMIT $2
          FOR UPDATE SKIP LOCKED`,
        [now.toISOString(), limit],
      );
      const tx: OutboxTx = {
        markPublished: async (id, at) => {
          await client.query('UPDATE outbox SET published_at = $2::timestamptz WHERE id = $1', [id, at.toISOString()]);
        },
        markFailed: async (id, attempts, nextAttemptAt, errorName) => {
          await client.query(
            'UPDATE outbox SET attempts = $2, next_attempt_at = $3::timestamptz, last_error = $4::jsonb WHERE id = $1',
            [id, attempts, nextAttemptAt.toISOString(), JSON.stringify({ name: errorName })],
          );
        },
        markDead: async (id, attempts, at, errorName) => {
          await client.query(
            'UPDATE outbox SET attempts = $2, dead_at = $3::timestamptz, last_error = $4::jsonb WHERE id = $1',
            [id, attempts, at.toISOString(), JSON.stringify({ name: errorName })],
          );
        },
      };
      const result = await fn(
        (rows as Array<Record<string, unknown>>).map((r) => ({
          id: String(r['id']),
          subject: String(r['subject']),
          envelope: r['envelope'] as Record<string, unknown>,
          attempts: Number(r['attempts']),
        })),
        tx,
      );
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
