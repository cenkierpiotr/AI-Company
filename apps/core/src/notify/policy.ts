/** Polityka dostarczania powiadomien: poza godzinami pracy kolejkujemy, wyjatki tylko dla statutory i alarmu. */
import { isWithinWorkHours, nextWorkStart, type WorkHours } from './work-hours.js';

export type NotificationKind = 'info' | 'approval' | 'incident' | 'statutory_deadline';

/** Tylko referencje, bez tresci (tresc moze zawierac PII i jest pobierana przy dostarczeniu). */
export interface Notification {
  kind: NotificationKind;
  channel: 'default' | 'alarm';
  ref: string;
}

export type Delivery =
  | { action: 'deliver_now'; reason?: 'statutory' | 'alarm' }
  | { action: 'queue'; releaseAt: Date };

export function decideDelivery(n: Notification, wh: WorkHours, now: Date): Delivery {
  if (n.kind === 'statutory_deadline') return { action: 'deliver_now', reason: 'statutory' };
  if (n.kind === 'incident' && n.channel === 'alarm') return { action: 'deliver_now', reason: 'alarm' };
  if (isWithinWorkHours(now, wh)) return { action: 'deliver_now' };
  return { action: 'queue', releaseAt: nextWorkStart(now, wh) };
}
