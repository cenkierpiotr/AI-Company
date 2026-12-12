import type { Queryable } from '../safety/counter-store.js';
import { insertRow, selectAll, selectOne, updateRow } from '../w53-common/pg-rows.js';
import type { Delivery, DeliveryStatus, Subscription, SubscriptionStatus } from './types.js';

export type DeliveryPatch = Partial<Pick<Delivery, 'status' | 'attempts' | 'nextAttemptAt' | 'lastError' | 'deliveredAt' | 'deadAt'>>;
export type SubscriptionPatch = Partial<Pick<Subscription, 'status' | 'approvedBy' | 'approvedAt'>>;

export interface WebhookStore {
  /** Idempotentnie po (event, url) wsrod nieusunietych; created=false gdy duplikat. */
  insertSubscription(s: Subscription): Promise<{ item: Subscription; created: boolean }>;
  getSubscription(id: string): Promise<Subscription | undefined>;
  transitionSubscription(id: string, from: readonly SubscriptionStatus[], patch: SubscriptionPatch): Promise<Subscription | undefined>;
  listSubscriptions(status?: SubscriptionStatus): Promise<Subscription[]>;
  /** Idempotentnie po (subscriptionId, eventId). */
  insertDelivery(d: Delivery): Promise<{ item: Delivery; created: boolean }>;
  getDelivery(id: string): Promise<Delivery | undefined>;
  transitionDelivery(id: string, from: readonly DeliveryStatus[], patch: DeliveryPatch): Promise<Delivery | undefined>;
  listDue(nowIso: string, limit: number): Promise<Delivery[]>;
  /**
   * Atomowy claim (lease): wymagalne dostawy 'queued' dostaja next_attempt_at = leaseUntilIso i sa zwracane
   * tylko jednemu workerowi. Inny worker ich nie zobaczy do konca leasingu (wyscig = brak podwojnej wysylki).
   */
  claimDue(nowIso: string, leaseUntilIso: string, limit: number): Promise<Delivery[]>;
  listDeliveries(status?: DeliveryStatus): Promise<Delivery[]>;
}

export class InMemoryWebhookStore implements WebhookStore {
  readonly subs = new Map<string, Subscription>();
  readonly deliveries = new Map<string, Delivery>();
  async insertSubscription(s: Subscription): Promise<{ item: Subscription; created: boolean }> {
    const dup = [...this.subs.values()].find((x) => x.status !== 'disabled' && x.event === s.event && x.url === s.url);
    if (dup) return { item: dup, created: false };
    this.subs.set(s.id, s);
    return { item: s, created: true };
  }
  async getSubscription(id: string): Promise<Subscription | undefined> {
    return this.subs.get(id);
  }
  async transitionSubscription(id: string, from: readonly SubscriptionStatus[], patch: SubscriptionPatch): Promise<Subscription | undefined> {
    const cur = this.subs.get(id);
    if (!cur || !from.includes(cur.status)) return undefined;
    const next = { ...cur, ...patch };
    this.subs.set(id, next);
    return next;
  }
  async listSubscriptions(status?: SubscriptionStatus): Promise<Subscription[]> {
    return [...this.subs.values()].filter((s) => !status || s.status === status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async insertDelivery(d: Delivery): Promise<{ item: Delivery; created: boolean }> {
    const dup = [...this.deliveries.values()].find((x) => x.subscriptionId === d.subscriptionId && x.eventId === d.eventId);
    if (dup) return { item: dup, created: false };
    this.deliveries.set(d.id, d);
    return { item: d, created: true };
  }
  async getDelivery(id: string): Promise<Delivery | undefined> {
    return this.deliveries.get(id);
  }
  async transitionDelivery(id: string, from: readonly DeliveryStatus[], patch: DeliveryPatch): Promise<Delivery | undefined> {
    const cur = this.deliveries.get(id);
    if (!cur || !from.includes(cur.status)) return undefined;
    const next = { ...cur, ...patch };
    this.deliveries.set(id, next);
    return next;
  }
  async listDue(nowIso: string, limit: number): Promise<Delivery[]> {
    return [...this.deliveries.values()]
      .filter((d) => d.status === 'queued' && d.nextAttemptAt <= nowIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit);
  }
  async claimDue(nowIso: string, leaseUntilIso: string, limit: number): Promise<Delivery[]> {
    // Bez await miedzy odczytem a zapisem: w jednym watku atomowe (odpowiednik SKIP LOCKED).
    const due = [...this.deliveries.values()]
      .filter((d) => d.status === 'queued' && d.nextAttemptAt <= nowIso)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(0, limit);
    return due.map((d) => {
      const leased = { ...d, nextAttemptAt: leaseUntilIso };
      this.deliveries.set(d.id, leased);
      return leased;
    });
  }
  async listDeliveries(status?: DeliveryStatus): Promise<Delivery[]> {
    return [...this.deliveries.values()].filter((d) => !status || d.status === status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

export class PgWebhookStore implements WebhookStore {
  constructor(private readonly db: Queryable) {}
  async insertSubscription(s: Subscription): Promise<{ item: Subscription; created: boolean }> {
    const row = await insertRow<Subscription>(this.db, 'webhook_subscriptions', s);
    if (row) return { item: row, created: true };
    const ex = await selectOne<Subscription>(this.db, "SELECT * FROM webhook_subscriptions WHERE event = $1 AND url = $2 AND status <> 'disabled'", [s.event, s.url]);
    return { item: ex ?? s, created: false };
  }
  getSubscription(id: string): Promise<Subscription | undefined> {
    return selectOne<Subscription>(this.db, 'SELECT * FROM webhook_subscriptions WHERE id = $1', [id]);
  }
  transitionSubscription(id: string, from: readonly SubscriptionStatus[], patch: SubscriptionPatch): Promise<Subscription | undefined> {
    return updateRow<Subscription>(this.db, 'webhook_subscriptions', id, patch, { column: 'status', values: from });
  }
  listSubscriptions(status?: SubscriptionStatus): Promise<Subscription[]> {
    return status
      ? selectAll<Subscription>(this.db, 'SELECT * FROM webhook_subscriptions WHERE status = $1 ORDER BY created_at', [status])
      : selectAll<Subscription>(this.db, 'SELECT * FROM webhook_subscriptions ORDER BY created_at');
  }
  async insertDelivery(d: Delivery): Promise<{ item: Delivery; created: boolean }> {
    const row = await insertRow<Delivery>(this.db, 'webhook_deliveries', d);
    if (row) return { item: row, created: true };
    const ex = await selectOne<Delivery>(this.db, 'SELECT * FROM webhook_deliveries WHERE subscription_id = $1 AND event_id = $2', [d.subscriptionId, d.eventId]);
    return { item: ex ?? d, created: false };
  }
  getDelivery(id: string): Promise<Delivery | undefined> {
    return selectOne<Delivery>(this.db, 'SELECT * FROM webhook_deliveries WHERE id = $1', [id]);
  }
  transitionDelivery(id: string, from: readonly DeliveryStatus[], patch: DeliveryPatch): Promise<Delivery | undefined> {
    return updateRow<Delivery>(this.db, 'webhook_deliveries', id, patch, { column: 'status', values: from });
  }
  listDue(nowIso: string, limit: number): Promise<Delivery[]> {
    return selectAll<Delivery>(this.db, "SELECT * FROM webhook_deliveries WHERE status = 'queued' AND next_attempt_at <= $1::timestamptz ORDER BY created_at LIMIT $2", [nowIso, limit]);
  }
  claimDue(nowIso: string, leaseUntilIso: string, limit: number): Promise<Delivery[]> {
    // Jedno zapytanie: wybor FOR UPDATE SKIP LOCKED + UPDATE tylko kolumny next_attempt_at (zgodnie z GRANT app_rw).
    return selectAll<Delivery>(
      this.db,
      `UPDATE webhook_deliveries SET next_attempt_at = $2::timestamptz
       WHERE id IN (
         SELECT id FROM webhook_deliveries
         WHERE status = 'queued' AND next_attempt_at <= $1::timestamptz
         ORDER BY created_at LIMIT $3 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [nowIso, leaseUntilIso, limit],
    );
  }
  listDeliveries(status?: DeliveryStatus): Promise<Delivery[]> {
    return status
      ? selectAll<Delivery>(this.db, 'SELECT * FROM webhook_deliveries WHERE status = $1 ORDER BY created_at LIMIT 500', [status])
      : selectAll<Delivery>(this.db, 'SELECT * FROM webhook_deliveries ORDER BY created_at LIMIT 500');
  }
}
