import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { decideDelivery, type Notification } from '../../src/notify/policy.js';
import { InMemoryNotificationQueue, NotificationDispatcher } from '../../src/notify/dispatcher.js';
import { DEFAULT_WORK_HOURS } from '../../src/notify/work-hours.js';

const info: Notification = { kind: 'info', channel: 'default', ref: 'n1' };
const statutory: Notification = { kind: 'statutory_deadline', channel: 'default', ref: 'n2' };
const alarm: Notification = { kind: 'incident', channel: 'alarm', ref: 'n3' };
const quietIncident: Notification = { kind: 'incident', channel: 'default', ref: 'n4' };
const night = new Date('2026-11-30T21:00:00Z'); // pon 22:00 Warszawa

describe('decideDelivery', () => {
  it('poza godzinami pracy kolejkuje do rana', () => {
    const d = decideDelivery(info, DEFAULT_WORK_HOURS, night);
    expect(d).toEqual({ action: 'queue', releaseAt: new Date('2026-12-01T07:00:00Z') });
  });
  it('w godzinach pracy dostarcza od razu', () => {
    expect(decideDelivery(info, DEFAULT_WORK_HOURS, new Date('2026-12-01T10:00:00Z')).action).toBe('deliver_now');
  });
  it('termin statutory omija kolejke w nocy', () => {
    const d = decideDelivery(statutory, DEFAULT_WORK_HOURS, night);
    expect(d).toEqual({ action: 'deliver_now', reason: 'statutory' });
  });
  it('incydent z kanalem alarmowym omija kolejke', () => {
    expect(decideDelivery(alarm, DEFAULT_WORK_HOURS, night)).toEqual({ action: 'deliver_now', reason: 'alarm' });
  });
  it('incydent bez kanalu alarmowego jest kolejkowany', () => {
    expect(decideDelivery(quietIncident, DEFAULT_WORK_HOURS, night).action).toBe('queue');
  });
  it('wylaczone godziny pracy: zawsze od razu', () => {
    expect(decideDelivery(info, { ...DEFAULT_WORK_HOURS, enabled: false }, night).action).toBe('deliver_now');
  });
});

describe('NotificationDispatcher (FakeClock)', () => {
  const make = () => {
    const clock = new FakeClock(night);
    const delivered: string[] = [];
    const queue = new InMemoryNotificationQueue();
    const d = new NotificationDispatcher({
      clock,
      queue,
      prefs: { get: async () => DEFAULT_WORK_HOURS },
      deliver: async (_person, n) => {
        delivered.push(n.ref);
      },
    });
    return { clock, delivered, queue, d };
  };

  it('powiadomienie o 22:00 jest dostarczone o 8:00', async () => {
    const { clock, delivered, d } = make();
    await d.notify('p1', info);
    expect(delivered).toEqual([]);
    clock.set(new Date('2026-12-01T06:59:00Z'));
    await d.releaseDue();
    expect(delivered).toEqual([]);
    clock.set(new Date('2026-12-01T07:00:00Z'));
    await d.releaseDue();
    expect(delivered).toEqual(['n1']);
    await d.releaseDue();
    expect(delivered).toEqual(['n1']); // brak duplikatu
  });

  it('alarm statutory dostarczony natychmiast i nie trafia do kolejki', async () => {
    const { delivered, queue, d } = make();
    await d.notify('p1', statutory);
    await d.notify('p1', alarm);
    expect(delivered).toEqual(['n2', 'n3']);
    expect(queue.size()).toBe(0);
  });

  it('kolejka zachowuje kolejnosc dodania', async () => {
    const { clock, delivered, d } = make();
    await d.notify('p1', info);
    await d.notify('p1', { ...info, ref: 'n5' });
    clock.set(new Date('2026-12-01T07:00:00Z'));
    await d.releaseDue();
    expect(delivered).toEqual(['n1', 'n5']);
  });

  it('blad dostarczenia zostawia wpis w kolejce do ponowienia', async () => {
    const clock = new FakeClock(night);
    const queue = new InMemoryNotificationQueue();
    let fail = true;
    const delivered: string[] = [];
    const d = new NotificationDispatcher({
      clock,
      queue,
      prefs: { get: async () => DEFAULT_WORK_HOURS },
      deliver: async (_p, n) => {
        if (fail) throw new Error('kanal niedostepny');
        delivered.push(n.ref);
      },
    });
    await d.notify('p1', info);
    clock.set(new Date('2026-12-01T07:00:00Z'));
    await expect(d.releaseDue()).resolves.toMatchObject({ failed: 1 });
    fail = false;
    await d.releaseDue();
    expect(delivered).toEqual(['n1']);
  });
});
