import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { TimerEngine } from '../../src/time/timers.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';
import { InMemoryIncidentStore, IncidentRegistry } from '../../src/compliance/incident-clock.js';

const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const H = 3_600_000;

function setup(start: string) {
  const clock = new FakeClock(new Date(start));
  const timers = new TimerEngine(clock, () => night);
  const store = new InMemoryIncidentStore();
  const reg = new IncidentRegistry(clock, timers, store);
  return { clock, timers, store, reg };
}

describe('zegar incydentow (art. 33 RODO)', () => {
  it('incydent RODO o 23:30 ma termin zgloszenia do UODO +72 h', async () => {
    const { reg } = setup('2026-06-01T21:30:00Z'); // 23:30 Warsaw
    const res = await reg.report({ kind: 'data_breach', severity: 'medium' });
    const uodo = res.deadlines.find((d) => d.kind === 'notify_uodo');
    expect(uodo?.dueAt.toISOString()).toBe('2026-06-04T21:30:00.000Z');
    expect(res.incident.detectedAt.toISOString()).toBe('2026-06-01T21:30:00.000Z');
  });

  it('timer statutory nie jest pauzowany cisza nocna', async () => {
    const { clock, timers, reg } = setup('2026-06-01T15:00:00Z'); // 17:00 Warsaw
    const res = await reg.report({ kind: 'data_breach', severity: 'high' });
    const uodo = res.deadlines.find((d) => d.kind === 'notify_uodo');
    expect(uodo).toBeDefined();
    // Termin statutory odpala sie dokladnie po 72 h, bez wzgledu na cisze nocna po drodze.
    clock.advance(71 * H + 59 * 60_000);
    expect(timers.poll().some((f) => f.id === `${res.incident.id}:notify_uodo`)).toBe(false);
    clock.advance(60_000);
    const fired = timers.poll();
    expect(fired.find((f) => f.id === `${res.incident.id}:notify_uodo`)?.kind).toBe('statutory');
  });

  it('termin w srodku nocy odpala sie dokladnie w terminie', async () => {
    const { clock, timers, reg } = setup('2026-06-01T22:00:00Z'); // 00:00 Warsaw, cisza
    const res = await reg.report({ kind: 'data_breach', severity: 'low' });
    clock.advance(72 * H);
    const fired = timers.poll().map((f) => f.id);
    expect(fired).toContain(`${res.incident.id}:notify_uodo`);
  });

  it('wazny incydent wlacza tez zawiadomienie osob, inny rodzaj tylko przeglad', async () => {
    const a = setup('2026-06-01T08:00:00Z');
    const high = await a.reg.report({ kind: 'data_breach', severity: 'high' });
    expect(high.deadlines.map((d) => d.kind).sort()).toEqual(['internal_review', 'notify_subjects', 'notify_uodo']);
    const b = setup('2026-06-01T08:00:00Z');
    const other = await b.reg.report({ kind: 'unauthorized_use', severity: 'medium' });
    expect(other.deadlines.map((d) => d.kind)).toEqual(['internal_review']);
  });

  it('termin kalendarzowy zachowuje tz Europe/Warsaw w wierszu', async () => {
    const { reg } = setup('2026-06-01T08:00:00Z');
    const res = await reg.report({ kind: 'data_breach', severity: 'low' });
    expect(res.deadlines.every((d) => d.tz === 'Europe/Warsaw')).toBe(true);
  });

  it('zamkniecie incydentu anuluje oczekujace timery', async () => {
    const { clock, timers, reg } = setup('2026-06-01T08:00:00Z');
    const res = await reg.report({ kind: 'data_breach', severity: 'low' });
    await reg.close(res.incident.id);
    clock.advance(100 * H);
    expect(timers.poll()).toEqual([]);
  });
});
