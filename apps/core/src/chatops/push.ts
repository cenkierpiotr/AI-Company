import type { Notification } from '../notify/policy.js';

export interface PushSubscriptionRow {
  personId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Port magazynu subskrypcji (adapter Postgres na push_subscriptions, migracja 0027). */
export interface SubscriptionStore {
  add(row: PushSubscriptionRow): Promise<void>;
  listFor(personId: string): Promise<PushSubscriptionRow[]>;
  remove(endpoint: string): Promise<void>;
}

export class InMemorySubscriptionStore implements SubscriptionStore {
  private rows = new Map<string, PushSubscriptionRow>();
  async add(row: PushSubscriptionRow): Promise<void> {
    this.rows.set(row.endpoint, { ...row });
  }
  async listFor(personId: string): Promise<PushSubscriptionRow[]> {
    return [...this.rows.values()].filter((r) => r.personId === personId).map((r) => ({ ...r }));
  }
  async remove(endpoint: string): Promise<void> {
    this.rows.delete(endpoint);
  }
}

/** Port wysylki Web Push (VAPID, biblioteka dopinana przy integracji). 'gone' = 404/410, subskrypcje usuwamy. */
export interface PushSender {
  send(sub: PushSubscriptionRow, body: string): Promise<'ok' | 'gone'>;
}

export interface PushDeps {
  subs: SubscriptionStore;
  sender: PushSender;
}

export class PushNotifier {
  constructor(private readonly d: PushDeps) {}

  /** Jako `deliver` dla NotificationDispatcher (M1-T14 decyduje kiedy). Payload: tylko referencja, nigdy tresc. */
  async deliver(personId: string, n: Notification): Promise<void> {
    const body = JSON.stringify({ kind: n.kind, ref: n.ref, url: '/inbox' });
    for (const s of await this.d.subs.listFor(personId)) {
      if ((await this.d.sender.send(s, body)) === 'gone') await this.d.subs.remove(s.endpoint);
    }
  }
}
