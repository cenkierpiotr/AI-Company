import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { IngestScheduler } from '../../src/p2p/ingest/scheduler.js';

describe('harmonogram ingestu (okno 07:00-18:30 Warszawa, co 30 min)', () => {
  it('zima: 05:59 UTC = 06:59 lokalnie poza oknem, 06:00 UTC = 07:00 w oknie', async () => {
    const clock = new FakeClock(new Date('2026-12-01T05:59:00Z'));
    let runs = 0;
    const s = new IngestScheduler(clock, async () => void runs++);
    expect(await s.tick()).toBe('outside_window');
    clock.set(new Date('2026-12-01T06:00:00Z'));
    expect(await s.tick()).toBe('ran');
    expect(runs).toBe(1);
  });

  it('co 30 minut, nie czesciej', async () => {
    const clock = new FakeClock(new Date('2026-12-01T09:00:00Z'));
    let runs = 0;
    const s = new IngestScheduler(clock, async () => void runs++);
    expect(await s.tick()).toBe('ran');
    clock.advance(10 * 60_000);
    expect(await s.tick()).toBe('too_soon');
    clock.advance(20 * 60_000);
    expect(await s.tick()).toBe('ran');
    expect(runs).toBe(2);
  });

  it('po 18:30 lokalnie (17:31 UTC zima) cisza, takze latem wg strefy', async () => {
    const clock = new FakeClock(new Date('2026-12-01T17:31:00Z'));
    const s = new IngestScheduler(clock, async () => undefined);
    expect(await s.tick()).toBe('outside_window');
    clock.set(new Date('2026-07-01T16:00:00Z'));
    expect(await s.tick()).toBe('ran');
    clock.set(new Date('2026-07-01T16:31:00Z'));
    expect(await s.tick()).toBe('outside_window');
  });
});
