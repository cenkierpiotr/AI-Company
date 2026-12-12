import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { TimerEngine } from '../../src/time/timers.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';
import { InMemoryDeadlineStore, P2pDeadlines, computeFireAt } from '../../src/p2p/deadlines.js';
import { RecordingAudit } from './helpers.js';

const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const INV = '11111111-1111-4111-8111-111111111111';
const ACTOR = '22222222-2222-4222-8222-222222222222';

function setup(start: string) {
  const clock = new FakeClock(new Date(start));
  const timers = new TimerEngine(clock, () => night);
  const store = new InMemoryDeadlineStore();
  const audit = new RecordingAudit();
  const svc = new P2pDeadlines({ clock, timers, store, audit, actor: { kind: 'system', id: ACTOR } });
  return { clock, timers, store, audit, svc };
}

describe('computeFireAt (fire_at w UTC z Europe/Warsaw)', () => {
  it('przejscie na czas letni 2026-03-29: termin 12:00 lokalnie to 10:00Z, dzien wczesniej 11:00Z', () => {
    expect(computeFireAt('2026-03-29', '12:00', 0, 'Europe/Warsaw').toISOString()).toBe('2026-03-29T10:00:00.000Z');
    expect(computeFireAt('2026-03-29', '12:00', 1, 'Europe/Warsaw').toISOString()).toBe('2026-03-28T11:00:00.000Z');
  });
  it('alarm -3 dni przez zmiane czasu zachowuje czas scienny', () => {
    // termin 2026-03-30 12:00 CEST, alarm 2026-03-27 12:00 CET = 11:00Z
    expect(computeFireAt('2026-03-30', '12:00', 3, 'Europe/Warsaw').toISOString()).toBe('2026-03-27T11:00:00.000Z');
  });
  it('przejscie na czas zimowy 2026-10-25: termin 12:00 to 11:00Z, alarm -1 dzien 10:00Z', () => {
    expect(computeFireAt('2026-10-25', '12:00', 0, 'Europe/Warsaw').toISOString()).toBe('2026-10-25T11:00:00.000Z');
    expect(computeFireAt('2026-10-25', '12:00', 1, 'Europe/Warsaw').toISOString()).toBe('2026-10-24T10:00:00.000Z');
  });
  it('odrzuca zla date lub godzine', () => {
    expect(() => computeFireAt('2026-13-01', '12:00', 0, 'Europe/Warsaw')).toThrow();
    expect(() => computeFireAt('2026-02-30', '12:00', 0, 'Europe/Warsaw')).toThrow();
    expect(() => computeFireAt('2026-03-01', '25:00', 0, 'Europe/Warsaw')).toThrow();
  });
});

describe('zegary faktury (ingest)', () => {
  it('payment_due zaklada termin i alarmy na 3 dni i 1 dzien przed', async () => {
    const { svc } = setup('2026-03-20T08:00:00Z');
    const rows = await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-03-29', dueTime: '12:00' });
    expect(rows.map((r) => [r.alertOffsetDays, r.dueAt.toISOString()])).toEqual([
      [3, '2026-03-26T11:00:00.000Z'],
      [1, '2026-03-28T11:00:00.000Z'],
      [0, '2026-03-29T10:00:00.000Z'],
    ]);
  });

  it('mpp i correction maja tylko termin glowny', async () => {
    const { svc } = setup('2026-03-20T08:00:00Z');
    const mpp = await svc.scheduleForInvoice(INV, { kind: 'mpp', dueDate: '2026-04-10' });
    const cor = await svc.scheduleForInvoice(INV, { kind: 'correction', dueDate: '2026-04-15' });
    expect(mpp).toHaveLength(1);
    expect(cor).toHaveLength(1);
  });

  it('ingest jest idempotentny dla tej samej faktury i rodzaju', async () => {
    const { svc, store } = setup('2026-03-20T08:00:00Z');
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-03-29' });
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-03-29' });
    expect(await store.listByInvoice(INV)).toHaveLength(3);
  });

  it('termin 2026-03-29 (czas letni) nie przesuwa terminu kalendarzowego', async () => {
    const { svc, clock, timers } = setup('2026-03-28T20:00:00Z');
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-03-29', dueTime: '12:00' });
    clock.set(new Date('2026-03-29T09:59:59Z'));
    expect(timers.poll().some((f) => f.id.endsWith(':0'))).toBe(false);
    clock.set(new Date('2026-03-29T10:00:00Z'));
    expect(timers.poll().some((f) => f.id.endsWith(':0'))).toBe(true);
  });

  it('termin 2026-10-25 (czas zimowy) nie przesuwa terminu kalendarzowego', async () => {
    const { svc, clock, timers } = setup('2026-10-24T20:00:00Z');
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-10-25', dueTime: '12:00' });
    clock.set(new Date('2026-10-25T10:59:59Z'));
    expect(timers.poll().some((f) => f.id.endsWith(':0'))).toBe(false);
    clock.set(new Date('2026-10-25T11:00:00Z'));
    expect(timers.poll().some((f) => f.id.endsWith(':0'))).toBe(true);
  });

  it('zegar statutory odpala o 23:30 mimo ciszy nocnej', async () => {
    const { svc, clock, timers } = setup('2026-06-01T08:00:00Z');
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-06-03', dueTime: '23:30' });
    clock.set(new Date('2026-06-03T21:29:00Z'));
    expect(timers.poll().filter((f) => f.id.endsWith(':0'))).toHaveLength(0);
    clock.set(new Date('2026-06-03T21:30:00Z')); // 23:30 Warsaw, cisza od 19:00
    const fired = timers.poll().filter((f) => f.id.endsWith(':0'));
    expect(fired).toHaveLength(1);
    expect(fired[0]?.kind).toBe('statutory');
  });

  it('zegar active pauzuje w nocy, statutory nie (ten sam silnik)', () => {
    const { clock, timers } = setup('2026-06-01T15:00:00Z'); // 17:00
    timers.scheduleActive('a', 3 * 3_600_000);
    timers.scheduleStatutory('s', new Date('2026-06-01T20:00:00Z')); // 22:00 lokalnie
    clock.set(new Date('2026-06-01T20:00:00Z'));
    const fired = timers.poll();
    expect(fired.map((f) => f.id)).toEqual(['s']);
  });

  it('korekta terminu faktury przelicza zegar i zapisuje audyt', async () => {
    const { svc, clock, timers, audit, store } = setup('2026-06-01T08:00:00Z');
    await svc.scheduleForInvoice(INV, { kind: 'payment_due', dueDate: '2026-06-10', dueTime: '12:00' });
    const res = await svc.reschedule(INV, { kind: 'payment_due', dueDate: '2026-06-20', dueTime: '12:00' });
    expect(res.map((r) => r.dueAt.toISOString())).toEqual([
      '2026-06-17T10:00:00.000Z',
      '2026-06-19T10:00:00.000Z',
      '2026-06-20T10:00:00.000Z',
    ]);
    expect(await store.listByInvoice(INV)).toHaveLength(3);
    // stary termin nie odpala
    clock.set(new Date('2026-06-10T10:00:00Z'));
    expect(timers.poll()).toHaveLength(0);
    clock.set(new Date('2026-06-20T10:00:00Z'));
    expect(timers.poll()).toHaveLength(3);
    expect(audit.entries).toHaveLength(1);
    const e = audit.entries[0]!;
    expect(e.action).toBe('p2p.deadline.rescheduled');
    expect(e.meta).toMatchObject({
      kind: 'payment_due',
      subject_id: INV,
      from_state: '2026-06-10T10:00:00.000Z',
      to_state: '2026-06-20T10:00:00.000Z',
    });
  });

  it('reschedule bez istniejacego zegara rzuca blad', async () => {
    const { svc } = setup('2026-06-01T08:00:00Z');
    await expect(svc.reschedule(INV, { kind: 'mpp', dueDate: '2026-06-20' })).rejects.toThrow(/Brak zegara/);
  });
});
