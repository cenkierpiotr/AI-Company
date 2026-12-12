import type { Queryable } from '../safety/counter-store.js';
import { notificationDedupeKey, type NotificationQueue, type QueuedNotification } from './dispatcher.js';
import type { Notification } from './policy.js';

export interface PgQueueOptions {
  maxAttempts?: number;
  /** Bazowy backoff w ms; kolejne proby: base * 2^(attempts-1), max 1h. */
  backoffBaseMs?: number;
  batchLimit?: number;
}

/** Trwala kolejka powiadomien (notification_queue, migracja 0038): idempotentna, z retry i backoffem. */
export class PgNotificationQueue implements NotificationQueue {
  private readonly maxAttempts: number;
  private readonly backoffBaseMs: number;
  private readonly batchLimit: number;
  constructor(
    private readonly db: Queryable,
    opts: PgQueueOptions = {},
  ) {
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.backoffBaseMs = opts.backoffBaseMs ?? 60_000;
    this.batchLimit = opts.batchLimit ?? 100;
  }

  async add(personId: string, n: Notification, releaseAt: Date): Promise<void> {
    await this.db.query(
      `INSERT INTO notification_queue (person_id, kind, channel, ref, dedupe_key, release_at, next_attempt_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (person_id, dedupe_key) DO NOTHING`,
      [personId, n.kind, n.channel, n.ref, notificationDedupeKey(n, releaseAt), releaseAt],
    );
  }

  async due(now: Date): Promise<QueuedNotification[]> {
    const r = await this.db.query(
      `SELECT id, person_id, kind, channel, ref, release_at FROM notification_queue
       WHERE status = 'pending' AND next_attempt_at <= $1
       ORDER BY created_at, id LIMIT $2`,
      [now, this.batchLimit],
    );
    return r.rows.map((x) => ({
      id: String(x['id']),
      personId: String(x['person_id']),
      notification: { kind: x['kind'], channel: x['channel'], ref: String(x['ref']) } as Notification,
      releaseAt: new Date(x['release_at'] as string | Date),
    }));
  }

  async markReleased(id: string): Promise<void> {
    await this.db.query(
      `UPDATE notification_queue SET status = 'released', released_at = now() WHERE id = $1 AND status = 'pending'`,
      [id],
    );
  }

  async markFailed(id: string, error: string, now: Date): Promise<void> {
    await this.db.query(
      `UPDATE notification_queue
       SET attempts = attempts + 1,
           last_error = left($2, 500),
           status = CASE WHEN attempts + 1 >= $3 THEN 'dead' ELSE status END,
           next_attempt_at = $4::timestamptz + (LEAST($5::bigint * power(2, attempts), 3600000) * interval '1 millisecond')
       WHERE id = $1 AND status = 'pending'`,
      [id, error, this.maxAttempts, now, this.backoffBaseMs],
    );
  }
}
