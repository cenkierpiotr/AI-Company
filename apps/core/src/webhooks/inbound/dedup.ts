// Idempotencja webhooków przychodzących: tabela dedup z TTL (K2).
// Tabela: migracja 0606_inbound_webhook_dedup (app_rw bez DELETE: release = wygasniecie rezerwacji).
import type { Queryable } from '../../safety/counter-store.js';

export const DEFAULT_DEDUP_TTL_MS = 7 * 24 * 3600 * 1000;

export interface DedupStore {
  /** true = pierwszy raz (zarezerwowano), false = duplikat w oknie TTL. */
  claim(route: string, eventId: string, now: Date, ttlMs: number): Promise<boolean>;
  /** Zwolnienie rezerwacji, gdy zapis do outboxa się nie udał (dostawca ponowi dostawę). */
  release(route: string, eventId: string): Promise<void>;
}

export class InMemoryDedupStore implements DedupStore {
  private readonly seen = new Map<string, number>();
  async claim(route: string, eventId: string, now: Date, ttlMs: number): Promise<boolean> {
    const k = `${route}\u0000${eventId}`;
    const exp = this.seen.get(k);
    if (exp !== undefined && exp > now.getTime()) return false;
    this.seen.set(k, now.getTime() + ttlMs);
    return true;
  }
  async release(route: string, eventId: string): Promise<void> {
    this.seen.delete(`${route}\u0000${eventId}`);
  }
}

export class PgDedupStore implements DedupStore {
  constructor(private readonly db: Queryable) {}
  async claim(route: string, eventId: string, now: Date, ttlMs: number): Promise<boolean> {
    const exp = new Date(now.getTime() + ttlMs);
    const r = await this.db.query(
      `INSERT INTO inbound_webhook_dedup (route, event_id, seen_at, expires_at) VALUES ($1, $2, $3::timestamptz, $4::timestamptz)
       ON CONFLICT (route, event_id) DO UPDATE SET seen_at = EXCLUDED.seen_at, expires_at = EXCLUDED.expires_at
         WHERE inbound_webhook_dedup.expires_at <= $3::timestamptz
       RETURNING 1 AS ok`,
      [route, eventId, now.toISOString(), exp.toISOString()],
    );
    return r.rows.length > 0;
  }
  async release(route: string, eventId: string): Promise<void> {
    // app_rw nie ma DELETE (0540): zwolnienie = wygasniecie rezerwacji, ktora claim() przejmie przy ponowieniu.
    await this.db.query('UPDATE inbound_webhook_dedup SET expires_at = seen_at WHERE route = $1 AND event_id = $2', [route, eventId]);
  }
}
