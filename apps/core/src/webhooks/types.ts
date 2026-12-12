// W9 Output Engine: webhooki wychodzace. Wyjscie tylko przez bramki (ADR-0013): allowlista hostow, tryb draft/live,
// aktywacja subskrypcji przez czlowieka (inny niz autor), podpis HMAC, audyt kazdej zmiany i dostawy.
export type WebhookMode = 'draft' | 'live';
export type SubscriptionStatus = 'pending' | 'active' | 'disabled';
export type DeliveryStatus = 'draft' | 'queued' | 'delivered' | 'dead';

export interface Subscription {
  id: string;
  /** Zdarzenie dokladne (invoice.created), z wildcardem (invoice.*) lub "*". */
  event: string;
  url: string;
  status: SubscriptionStatus;
  createdBy: string;
  approvedBy: string | null;
  createdAt: string;
  approvedAt: string | null;
}

export interface Delivery {
  id: string;
  subscriptionId: string;
  event: string;
  /** Identyfikator zdarzenia nadawcy: dostawa idempotentna po (subskrypcja, eventId). */
  eventId: string;
  /** Gotowe cialo JSON (podpisywane przy kazdej probie swiezym znacznikiem czasu). */
  body: string;
  status: DeliveryStatus;
  attempts: number;
  nextAttemptAt: string;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
  deadAt: string | null;
}

export const SIGNATURE_HEADER = 'x-acos-signature';
export const TIMESTAMP_HEADER = 'x-acos-timestamp';
export const EVENT_HEADER = 'x-acos-event';
export const DELIVERY_HEADER = 'x-acos-delivery-id';
export const SIGNATURE_TOLERANCE_SEC = 300;

const EVENT_RE = /^(\*|[a-z][a-z0-9_]*(\.([a-z0-9_]+|\*))*)$/;
export const isValidEventPattern = (e: string): boolean => e.length <= 120 && EVENT_RE.test(e);
export const isValidEventName = (e: string): boolean => isValidEventPattern(e) && !e.includes('*');

/** "*" pasuje do wszystkiego; "a.*" do a.b i a.b.c; inaczej rownosc. */
export function eventMatches(pattern: string, event: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) return event.startsWith(pattern.slice(0, -1));
  return pattern === event;
}
