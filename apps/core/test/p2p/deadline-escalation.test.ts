import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { TimerEngine } from '../../src/time/timers.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';
import { InMemoryNotificationQueue, NotificationDispatcher } from '../../src/notify/dispatcher.js';
import { DEFAULT_WORK_HOURS } from '../../src/notify/work-hours.js';
import type { Notification } from '../../src/notify/policy.js';
import { DeadlineEscalator, InMemoryDeadlineStore, P2pDeadlines } from '../../src/p2p/deadlines.js';
import { RecordingAudit } from './helpers.js';

const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const INV = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';
const PERSON = 'person-1';

function setup() {
  const clock = new FakeClock(new Date('2026-06-01T08:00:00Z'));
  const timers = new TimerEngine(clock, () => night);
  const store = new InMemoryDeadlineStore();
  const svc = new P2pDeadlines({ clock, timers, store, audit: new RecordingAudit(), actor: { kind: 'system', id: ACTOR } });
  const queue = new InMemoryNotificationQueue();
  const delivered: Array<{ at: Date; n: Notification }> = [];
  const dispatcher = new NotificationDispatcher({
    clock,
    queue,
    prefs: { get: async () => DEFAULT_WORK_HOURS },
    deliver: async (_p, n) => {
      delivered.push({ at: clock.now(), n });
    },
  });
  const escalator = new DeadlineEscalator({ store, dispatcher, recipients: [PERSON] });
  return { clock, timers, svc, queue, delivered, escalator };
}

describe('eskalacja terminow P2P (alarm nocny)', () => {
  it('alarm o 23:30 jest dostarczony natychmiast kanalem alarmowym, z pominieciem kolejki', async () => {
    const { clock, timers, svc, queue, delivered, escalator } = setup();
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-06-03', dueTime: '23:30' });
    clock.set(new Date('2026-06-02T21:30:00Z'));
    expect((await escalator.handleFired(timers.poll())).escalated).toBe(1);
    delivered.length = 0;
    clock.set(new Date('2026-06-03T21:30:00Z'));
    const res = await escalator.handleFired(timers.poll());
    expect(res.escalated).toBe(1);
    expect(queue.size()).toBe(0);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]!.at.toISOString()).toBe('2026-06-03T21:30:00.000Z');
    expect(delivered[0]!.n).toMatchObject({ kind: 'statutory_deadline', channel: 'alarm' });
  });

  it('3 doby: alarmy -3d, -1d i termin trafiaja natychmiast, takze w nocy i w weekend', async () => {
    const { clock, timers, svc, queue, delivered, escalator } = setup();
    // 2026-06-06 sobota 23:30 lokalnie; alarmy: 06-03 23:30 (sr), 06-05 23:30 (pt), 06-06 23:30 (sob)
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-06-06', dueTime: '23:30' });
    const end = Date.parse('2026-06-07T00:00:00Z');
    let escalated = 0;
    while (clock.nowMs() < end) {
      clock.advance(15 * 60_000);
      escalated += (await escalator.handleFired(timers.poll())).escalated;
    }
    expect(escalated).toBe(3);
    expect(delivered).toHaveLength(3);
    expect(queue.size()).toBe(0);
    expect(delivered.map((d) => d.at.toISOString())).toEqual([
      '2026-06-03T21:30:00.000Z',
      '2026-06-05T21:30:00.000Z',
      '2026-06-06T21:30:00.000Z',
    ]);
  });

  it('ignoruje timery spoza modulu P2P', async () => {
    const { escalator } = setup();
    const res = await escalator.handleFired([{ id: 'abc:notify_uodo', kind: 'statutory', firedAt: new Date() }]);
    expect(res).toEqual({ escalated: 0, ignored: 1 });
  });

  it('referencja powiadomienia to id wiersza, bez tresci faktury', async () => {
    const { clock, timers, svc, delivered, escalator } = setup();
    const [row] = await svc.scheduleForInvoice(INV, { kind: 'mpp', dueDate: '2026-06-03', dueTime: '23:30' });
    clock.set(new Date('2026-06-03T21:30:00Z'));
    await escalator.handleFired(timers.poll());
    expect(delivered[0]!.n.ref).toBe(row!.id);
  });
});
