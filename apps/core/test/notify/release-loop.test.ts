import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '@acos/testing';
import { NotificationReleaseLoop } from '../../src/notify/release-loop.js';

const mk = (iso: string, fn = async () => ({ released: 1, failed: 0 })) => {
  const clock = new FakeClock(new Date(iso));
  const releaseDue = vi.fn(fn);
  const onError = vi.fn();
  return { clock, releaseDue, onError, loop: new NotificationReleaseLoop({ clock, dispatcher: { releaseDue }, onError }) };
};

describe('NotificationReleaseLoop', () => {
  it('zwalnia w oknie dziennym (lato 10:00 Warszawa = 08:00Z)', async () => {
    const t = mk('2026-07-15T08:00:00Z');
    expect(await t.loop.tick()).toBe('released');
    expect(t.releaseDue).toHaveBeenCalledTimes(1);
  });
  it('granice okna: 06:59 poza, 07:00 w, 18:29 w, 18:30 poza (zima, UTC+1)', async () => {
    const t = mk('2026-01-15T05:59:00Z');
    expect(await t.loop.tick()).toBe('outside_window');
    t.clock.set(new Date('2026-01-15T06:00:00Z'));
    expect(await t.loop.tick()).toBe('released');
    t.clock.set(new Date('2026-01-15T17:29:00Z'));
    expect(await t.loop.tick()).toBe('released');
    t.clock.set(new Date('2026-01-15T17:30:00Z'));
    expect(await t.loop.tick()).toBe('outside_window');
    expect(t.releaseDue).toHaveBeenCalledTimes(2);
  });
  it('noc: nie wola dispatchera', async () => {
    const t = mk('2026-07-15T21:00:00Z');
    expect(await t.loop.tick()).toBe('outside_window');
    expect(t.releaseDue).not.toHaveBeenCalled();
  });
  it('blad zglaszany do onError, nie rzuca; overlap pomijany', async () => {
    let release!: () => void;
    const t = mk('2026-07-15T08:00:00Z', () => new Promise((r) => { release = () => r({ released: 0, failed: 0 }); }));
    const first = t.loop.tick();
    expect(await t.loop.tick()).toBe('overlap');
    release();
    expect(await first).toBe('released');
    const e = mk('2026-07-15T08:00:00Z', async () => { throw new Error('x'); });
    expect(await e.loop.tick()).toBe('error');
    expect(e.onError).toHaveBeenCalled();
  });
  it('start/stop: stop zatrzymuje timer', async () => {
    vi.useFakeTimers();
    try {
      const t = mk('2026-07-15T08:00:00Z');
      t.loop.start(1000);
      await vi.advanceTimersByTimeAsync(2500);
      const n = t.releaseDue.mock.calls.length;
      expect(n).toBeGreaterThanOrEqual(3);
      t.loop.stop();
      await vi.advanceTimersByTimeAsync(5000);
      expect(t.releaseDue.mock.calls.length).toBe(n);
    } finally {
      vi.useRealTimers();
    }
  });
});
