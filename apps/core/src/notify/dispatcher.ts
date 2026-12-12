import { createHash } from 'node:crypto';
import type { Clock } from '@acos/contracts';
import { decideDelivery, type Delivery, type Notification } from './policy.js';
import type { WorkHours } from './work-hours.js';

export interface QueuedNotification {
  id: string;
  personId: string;
  notification: Notification;
  releaseAt: Date;
}

/** Port kolejki (adapter Postgres: PgNotificationQueue na tabeli notification_queue, migracja 0038). */
export interface NotificationQueue {
  /** Idempotentne: ten sam (person, notification, releaseAt) dodany drugi raz nie tworzy duplikatu. */
  add(personId: string, notification: Notification, releaseAt: Date): Promise<void>;
  /** Wpisy gotowe do wydania (termin i ewentualny backoff minely), niezwolnione, w kolejnosci dodania. */
  due(now: Date): Promise<QueuedNotification[]>;
  markReleased(id: string): Promise<void>;
  /** Blad dostarczenia: zwieksza licznik prob i przesuwa ponowienie (backoff); po limicie prob wpis przechodzi w 'dead'. */
  markFailed?(id: string, error: string, now: Date): Promise<void>;
}

/** Klucz idempotencji wpisu kolejki. */
export function notificationDedupeKey(n: Notification, releaseAt: Date): string {
  return createHash('sha256').update(JSON.stringify([n.kind, n.channel, n.ref, releaseAt.toISOString()])).digest('hex');
}

export class InMemoryNotificationQueue implements NotificationQueue {
  private seq = 0;
  private items: QueuedNotification[] = [];
  async add(personId: string, notification: Notification, releaseAt: Date): Promise<void> {
    const key = notificationDedupeKey(notification, releaseAt);
    if (this.items.some((i) => i.personId === personId && notificationDedupeKey(i.notification, i.releaseAt) === key)) return;
    this.items.push({ id: String(++this.seq), personId, notification, releaseAt });
  }
  async due(now: Date): Promise<QueuedNotification[]> {
    return this.items.filter((i) => i.releaseAt.getTime() <= now.getTime());
  }
  async markReleased(id: string): Promise<void> {
    this.items = this.items.filter((i) => i.id !== id);
  }
  size(): number {
    return this.items.length;
  }
}

export interface DispatcherDeps {
  clock: Clock;
  queue: NotificationQueue;
  prefs: { get(personId: string): Promise<WorkHours> };
  deliver(personId: string, n: Notification): Promise<void>;
}

export class NotificationDispatcher {
  constructor(private readonly deps: DispatcherDeps) {}

  async notify(personId: string, n: Notification): Promise<Delivery> {
    const wh = await this.deps.prefs.get(personId);
    const d = decideDelivery(n, wh, this.deps.clock.now());
    if (d.action === 'deliver_now') await this.deps.deliver(personId, n);
    else await this.deps.queue.add(personId, n, d.releaseAt);
    return d;
  }

  /** Zwalnia wpisy, ktorych termin minal. Blad dostarczenia zostawia wpis do ponowienia. */
  async releaseDue(): Promise<{ released: number; failed: number }> {
    let released = 0;
    let failed = 0;
    for (const item of await this.deps.queue.due(this.deps.clock.now())) {
      try {
        await this.deps.deliver(item.personId, item.notification);
        await this.deps.queue.markReleased(item.id);
        released++;
      } catch (e) {
        failed++;
        await this.deps.queue.markFailed?.(item.id, e instanceof Error ? e.message : String(e), this.deps.clock.now());
      }
    }
    return { released, failed };
  }
}

