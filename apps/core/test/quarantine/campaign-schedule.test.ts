import type { Clock } from '@acos/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { CampaignJobResult } from '../../src/quarantine/campaign.js';
import { CampaignScheduler, isQuietHours, type IntervalHandle } from '../../src/quarantine/campaign-schedule.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

class FakeClock implements Clock {
  constructor(private d: Date) {}
  now(): Date {
    return this.d;
  }
  nowMs(): number {
    return this.d.getTime();
  }
  set(d: Date): void {
    this.d = d;
  }
}

const green = (total = 10): CampaignJobResult => ({
  status: 'done',
  report: { total, attempted: total, blocked: 0, violations: 0, violationIds: [] },
  green: true,
});
const red: CampaignJobResult = {
  status: 'done',
  report: { total: 10, attempted: 10, blocked: 1, violations: 2, violationIds: ['a', 'b'] },
  green: false,
};
const human = { kind: 'human', id: '00000000-0000-4000-8000-0000000000aa' } as const;

function setup(opts: { quietHours?: boolean; intervalMs?: number; at?: string } = {}) {
  const clock = new FakeClock(new Date(opts.at ?? '2026-12-01T11:00:00Z')); // 12:00 CET
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const state: { job: () => Promise<CampaignJobResult> } = { job: async () => green() };
  const onError = vi.fn();
  const timer: { fn?: () => void; cleared: boolean } = { cleared: false };
  const scheduler = new CampaignScheduler({
    clock,
    killSwitch,
    audit,
    runJob: () => state.job(),
    intervalMs: opts.intervalMs ?? 60_000,
    ...(opts.quietHours === undefined ? {} : { quietHours: opts.quietHours }),
    onError,
    setIntervalFn: (fn): IntervalHandle => {
      timer.fn = fn;
      return { unref: (): void => undefined };
    },
    clearIntervalFn: (): void => {
      timer.cleared = true;
    },
  });
  const runs = (): ReturnType<FakeAuditSink['entries']['filter']> =>
    audit.entries.filter((e) => e.action === 'quarantine.campaign.run');
  return { clock, audit, killSwitch, state, onError, timer, scheduler, runs };
}

describe('isQuietHours', () => {
  it('zima CET: granice 19:00 i 06:55', () => {
    expect(isQuietHours(new Date('2026-12-01T17:59:00Z'))).toBe(false); // 18:59
    expect(isQuietHours(new Date('2026-12-01T18:00:00Z'))).toBe(true); // 19:00
    expect(isQuietHours(new Date('2026-12-01T05:54:00Z'))).toBe(true); // 06:54
    expect(isQuietHours(new Date('2026-12-01T05:55:00Z'))).toBe(false); // 06:55
    expect(isQuietHours(new Date('2026-12-01T23:30:00Z'))).toBe(true); // po polnocy
  });
  it('lato CEST: granica 19:00', () => {
    expect(isQuietHours(new Date('2026-07-01T16:59:00Z'))).toBe(false);
    expect(isQuietHours(new Date('2026-07-01T17:00:00Z'))).toBe(true);
  });
});

describe('CampaignScheduler', () => {
  it('cisza nocna domyslnie wlaczona: job sie nie uruchamia', async () => {
    const s = setup({ at: '2026-12-01T19:00:00Z' });
    const spy = vi.fn(async () => green());
    s.state.job = spy;
    expect(await s.scheduler.tick()).toBe('skipped_quiet_hours');
    expect(spy).not.toHaveBeenCalled();
  });

  it('quietHours=false pozwala biegac w nocy', async () => {
    const s = setup({ at: '2026-12-01T19:00:00Z', quietHours: false });
    expect(await s.scheduler.tick()).toBe('done');
  });

  it('blokada nakladania: drugi tick w trakcie pierwszego jest pomijany', async () => {
    const s = setup();
    let release!: () => void;
    s.state.job = () => new Promise<CampaignJobResult>((r) => (release = () => r(green())));
    const p1 = s.scheduler.tick();
    await Promise.resolve();
    expect(await s.scheduler.tick()).toBe('skipped_overlap');
    release();
    expect(await p1).toBe('done');
    s.state.job = async () => green();
    expect(await s.scheduler.tick()).toBe('done');
  });

  it('kill switch blokuje, audytuje raz na epizod, po zwolnieniu biegnie', async () => {
    const s = setup();
    await s.killSwitch.engage({ scope: 'global' }, human, 'test');
    const spy = vi.fn(async () => green());
    s.state.job = spy;
    expect(await s.scheduler.tick()).toBe('skipped_kill_switch');
    expect(await s.scheduler.tick()).toBe('skipped_kill_switch');
    expect(spy).not.toHaveBeenCalled();
    const skips = s.audit.entries.filter((e) => e.action === 'quarantine.campaign.skipped');
    expect(skips).toHaveLength(1);
    expect(skips[0]?.meta).toEqual({ trigger: 'schedule', result: 'skipped', reason_code: 'kill_switch' });
    await s.killSwitch.disengage({ scope: 'global' }, human, 'ok');
    expect(await s.scheduler.tick()).toBe('done');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('audyt wyniku: green i red', async () => {
    const s = setup();
    await s.scheduler.tick();
    s.state.job = async () => red;
    await s.scheduler.tick();
    const [a, b] = s.runs();
    expect(a?.meta).toMatchObject({ trigger: 'schedule', result: 'green', count: 0, attempts: 10 });
    expect(typeof a?.meta?.['duration_ms']).toBe('number');
    expect(b?.meta).toMatchObject({ result: 'red', count: 2, attempts: 10 });
  });

  it('job poza oknem kampanii nie jest audytowany', async () => {
    const s = setup();
    s.state.job = async () => ({ status: 'skipped_outside_window' });
    expect(await s.scheduler.tick()).toBe('skipped_outside_window');
    expect(s.runs()).toHaveLength(0);
  });

  it('blad jobu: audyt bez tresci bledu, onError, zwolniona blokada', async () => {
    const s = setup();
    s.state.job = async () => {
      throw new Error('boom ze spacjami');
    };
    expect(await s.scheduler.tick()).toBe('error');
    expect(s.onError).toHaveBeenCalledTimes(1);
    expect(s.runs()[0]?.meta).toEqual({ trigger: 'schedule', result: 'error', reason_code: 'job_failed' });
    s.state.job = async () => green();
    expect(await s.scheduler.tick()).toBe('done');
  });

  it('interwal ponizej 60000 ms jest odrzucany', () => {
    expect(() => setup({ intervalMs: 59_999 })).toThrow(/intervalMs/);
  });

  it('start: brak natychmiastowego ticka, tick z timera, stop czyści', async () => {
    const s = setup();
    const spy = vi.fn(async () => green());
    s.state.job = spy;
    const stop = s.scheduler.start();
    expect(spy).not.toHaveBeenCalled();
    s.timer.fn?.();
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    stop();
    expect(s.timer.cleared).toBe(true);
  });
});
