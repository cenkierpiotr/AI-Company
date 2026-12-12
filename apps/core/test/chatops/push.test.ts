import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import {
  InMemorySubscriptionStore,
  PushNotifier,
  type PushSender,
  type PushSubscriptionRow,
} from '../../src/chatops/push.js';
import { InMemoryNotificationQueue, NotificationDispatcher } from '../../src/notify/dispatcher.js';
import { DEFAULT_WORK_HOURS } from '../../src/notify/work-hours.js';

const PERSON = '11111111-1111-4111-8111-111111111111';
const sub = (n: number): PushSubscriptionRow => ({
  personId: PERSON,
  endpoint: `https://push.example/${n}`,
  keys: { p256dh: 'k', auth: 'a' },
});

class FakeSender implements PushSender {
  sent: { endpoint: string; body: string }[] = [];
  gone = new Set<string>();
  async send(s: PushSubscriptionRow, body: string): Promise<'ok' | 'gone'> {
    if (this.gone.has(s.endpoint)) return 'gone';
    this.sent.push({ endpoint: s.endpoint, body });
    return 'ok';
  }
}

function setup(now: Date) {
  const clock = new FakeClock(now);
  const subs = new InMemorySubscriptionStore();
  const sender = new FakeSender();
  const push = new PushNotifier({ subs, sender });
  const dispatcher = new NotificationDispatcher({
    clock,
    queue: new InMemoryNotificationQueue(),
    prefs: { get: async () => DEFAULT_WORK_HOURS },
    deliver: (personId, n) => push.deliver(personId, n),
  });
  return { clock, subs, sender, dispatcher };
}

describe('PushNotifier', () => {
  it('wysyla do wszystkich urzadzen osoby, a payload ma tylko referencje (bez tresci)', async () => {
    const t = setup(new Date('2026-12-01T10:00:00Z'));
    await t.subs.add(sub(1));
    await t.subs.add(sub(2));
    await t.dispatcher.notify(PERSON, { kind: 'approval', channel: 'default', ref: 'approval:abc' });
    expect(t.sender.sent).toHaveLength(2);
    const body = JSON.parse(t.sender.sent[0]!.body) as Record<string, unknown>;
    expect(body).toEqual({ kind: 'approval', ref: 'approval:abc', url: '/inbox' });
  });

  it('respektuje M1-T14: noca kolejkuje, termin statutory omija kolejke', async () => {
    const t = setup(new Date('2026-11-30T21:00:00Z')); // 22:00 Warszawa
    await t.subs.add(sub(1));
    await t.dispatcher.notify(PERSON, { kind: 'approval', channel: 'default', ref: 'approval:abc' });
    expect(t.sender.sent).toHaveLength(0);
    await t.dispatcher.notify(PERSON, { kind: 'statutory_deadline', channel: 'default', ref: 'deadline:1' });
    expect(t.sender.sent).toHaveLength(1);
  });

  it('usuwa wygasla subskrypcje (410 Gone), a pozostale dalej dzialaja', async () => {
    const t = setup(new Date('2026-12-01T10:00:00Z'));
    await t.subs.add(sub(1));
    await t.subs.add(sub(2));
    t.sender.gone.add(sub(1).endpoint);
    await t.dispatcher.notify(PERSON, { kind: 'approval', channel: 'default', ref: 'r' });
    expect((await t.subs.listFor(PERSON)).map((s) => s.endpoint)).toEqual([sub(2).endpoint]);
  });

  it('brak subskrypcji nie jest bledem', async () => {
    const t = setup(new Date('2026-12-01T10:00:00Z'));
    await expect(t.dispatcher.notify(PERSON, { kind: 'info', channel: 'default', ref: 'r' })).resolves.toBeDefined();
  });
});
