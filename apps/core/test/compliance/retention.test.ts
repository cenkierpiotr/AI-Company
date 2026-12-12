import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import type { NightModeSettings } from '../../src/settings/night-mode.js';
import {
  InMemoryRetentionStore,
  MIN_RETENTION_MONTHS,
  RetentionPolicyService,
  runRetentionPurge,
  type Purger,
} from '../../src/compliance/retention.js';

const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };

describe('polityka retencji logow', () => {
  it('minimum to 6 miesiecy', () => {
    expect(MIN_RETENTION_MONTHS).toBe(6);
  });

  it('odrzuca skrocenie ponizej 6 miesiecy', async () => {
    const svc = new RetentionPolicyService(new InMemoryRetentionStore());
    await expect(svc.set('llm_calls', 5)).rejects.toThrow(/6/);
    await expect(svc.set('llm_calls', 0)).rejects.toThrow();
    await expect(svc.set('llm_calls', 6.5)).rejects.toThrow();
  });

  it('przyjmuje 6 i wiecej, nie pozwala pozniej skrocic', async () => {
    const svc = new RetentionPolicyService(new InMemoryRetentionStore());
    await svc.set('llm_calls', 12);
    expect((await svc.list())[0]?.months).toBe(12);
    await svc.set('llm_calls', 6);
    expect((await svc.list())[0]?.months).toBe(6);
    await expect(svc.set('llm_calls', 3)).rejects.toThrow();
    expect((await svc.list())[0]?.months).toBe(6);
  });

  it('wymaga poprawnej nazwy tabeli', async () => {
    const svc = new RetentionPolicyService(new InMemoryRetentionStore());
    await expect(svc.set('x; DROP TABLE a', 12)).rejects.toThrow();
  });
});

describe('zadanie czyszczace', () => {
  async function prepare(at: string) {
    const clock = new FakeClock(new Date(at));
    const store = new InMemoryRetentionStore();
    const svc = new RetentionPolicyService(store);
    await svc.set('llm_calls', 6);
    const calls: Array<{ table: string; cutoff: Date }> = [];
    const purger: Purger = { purge: async (table, cutoff) => { calls.push({ table, cutoff }); return 3; } };
    return { clock, store, purger, calls };
  }

  it('w nocy nie robi nic (cisza 19:00-06:55 w Europe/Warsaw)', async () => {
    const { clock, store, purger, calls } = await prepare('2026-06-01T21:30:00Z'); // 23:30
    const r = await runRetentionPurge({ clock, store, purger, settings: () => night });
    expect(r.ran).toBe(false);
    expect(calls).toEqual([]);
  });

  it('w dzien czysci z cutoff = teraz minus 6 miesiecy', async () => {
    const { clock, store, purger, calls } = await prepare('2026-06-01T08:00:00Z');
    const r = await runRetentionPurge({ clock, store, purger, settings: () => night });
    expect(r.ran).toBe(true);
    expect(r.deleted).toBe(3);
    expect(calls[0]?.table).toBe('llm_calls');
    expect(calls[0]?.cutoff.toISOString()).toBe('2025-12-01T09:00:00.000Z');
  });

  it('moment 06:54 lokalnie to jeszcze cisza, 06:55 juz dzien', async () => {
    const a = await prepare('2026-06-01T04:54:00Z'); // 06:54
    expect((await runRetentionPurge({ ...a, settings: () => night })).ran).toBe(false);
    const b = await prepare('2026-06-01T04:55:00Z'); // 06:55
    expect((await runRetentionPurge({ ...b, settings: () => night })).ran).toBe(true);
  });

  it('polityka wymuszona w runie: zbyt krotki wpis z bazy jest podnoszony do 6 mies.', async () => {
    const { clock, store, purger, calls } = await prepare('2026-06-01T08:00:00Z');
    await store.upsertRaw('llm_calls', 1); // symulacja zepsutego wiersza
    await runRetentionPurge({ clock, store, purger, settings: () => night });
    expect(calls[0]?.cutoff.toISOString()).toBe('2025-12-01T09:00:00.000Z');
  });
});
