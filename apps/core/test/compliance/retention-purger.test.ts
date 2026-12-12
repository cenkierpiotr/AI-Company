import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import type { AuditEntry } from '@acos/contracts';
import { InMemoryRetentionStore, PgPurger, RetentionJob, RETENTION_PURGE_ACTOR } from '../../src/compliance/index.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';

const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
type Q = { text: string; params: unknown[] | undefined };

function mk(opts: { open?: boolean; subjects?: string[]; deleted?: number } = {}) {
  const queries: Q[] = [];
  const audits: AuditEntry[] = [];
  const shredded: string[] = [];
  const db = {
    query: async (text: string, params?: unknown[]) => {
      queries.push({ text, params });
      if (text.includes("status = 'open'")) return { rows: opts.open ? [{ x: 1 }] : [] };
      if (text.includes('FROM subject_keys')) return { rows: (opts.subjects ?? []).map((s) => ({ subject_id: s })) };
      if (text.includes('WITH old')) return { rows: [{ n: opts.deleted ?? 2 }] };
      return { rows: [] };
    },
  };
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const purger = new PgPurger({
    db,
    clock,
    audit: { append: async (e: AuditEntry) => void audits.push(e) },
    shred: async (id) => void shredded.push(id),
  });
  return { purger, queries, audits, shredded, db, clock };
}
const old = new Date('2026-01-01T00:00:00Z');

describe('PgPurger', () => {
  it('usuwa tylko zamkniete incydenty i audytuje', async () => {
    const t = mk();
    expect(await t.purger.purge('incidents', old)).toBe(2);
    const q = t.queries[0]!.text;
    expect(q).toContain("status = 'closed'");
    expect(q).not.toContain("'open'");
    expect(t.audits).toHaveLength(1);
    expect(t.audits[0]).toMatchObject({ action: 'retention.purge', actor: { kind: 'system', id: RETENTION_PURGE_ACTOR }, meta: { scope: 'incidents', count: 2 } });
  });

  it('odrzuca cutoff krotszy niz 6 miesiecy', async () => {
    const t = mk();
    await expect(t.purger.purge('incidents', new Date('2026-10-01T00:00:00Z'))).rejects.toThrow(/retencj/);
    expect(t.queries).toHaveLength(0);
  });

  it('crypto-shredding: niszczy klucze i audytuje kazdy podmiot', async () => {
    const t = mk({ subjects: ['a', 'b'] });
    expect(await t.purger.purge('subject_keys', old)).toBe(2);
    expect(t.shredded).toEqual(['a', 'b']);
    expect(t.audits.map((a) => a.meta?.['subject_id'])).toEqual(['a', 'b', undefined]);
  });

  it('wstrzymuje shredding przy otwartym incydencie', async () => {
    const t = mk({ open: true, subjects: ['a'] });
    expect(await t.purger.purge('subject_keys', old)).toBe(0);
    expect(t.shredded).toEqual([]);
    expect(t.audits[0]?.meta).toMatchObject({ result: 'skipped', reason_code: 'open_incident' });
  });

  it('pomija nieobslugiwane tabele (np. audit_log) z audytem', async () => {
    const t = mk();
    expect(await t.purger.purge('audit_log', old)).toBe(0);
    expect(t.queries).toHaveLength(0);
    expect(t.audits[0]?.meta).toMatchObject({ reason_code: 'unsupported_table' });
  });
});

describe('RetentionJob', () => {
  function job(iso: string, claimed = true) {
    const clock = new FakeClock(new Date(iso));
    const calls: string[] = [];
    const store = new InMemoryRetentionStore();
    void store.upsert('incidents', 6);
    const j = new RetentionJob({
      clock,
      db: {
        query: async (text: string) => {
          calls.push(text);
          return { rows: text.startsWith('INSERT') && claimed ? [{ run_date: 'x' }] : [] };
        },
      },
      store,
      purger: { purge: async () => 3 },
      settings: async () => night,
    });
    return { j, calls };
  }
  it('uruchamia w oknie dziennym raz dziennie', async () => {
    const a = job('2026-11-30T10:00:00Z');
    expect(await a.j.tick()).toBe('done');
    expect(a.calls.some((c) => c.startsWith('UPDATE'))).toBe(true);
    expect(await job('2026-11-30T10:00:00Z', false).j.tick()).toBe('already_ran');
  });
  it('nie uruchamia w nocy ani poza oknem 07-18', async () => {
    expect(await job('2026-11-30T20:00:00Z').j.tick()).toBe('quiet_hours'); // 21:00 CET
    expect(await job('2026-11-30T17:30:00Z').j.tick()).toBe('outside_window'); // 18:30 CET
    expect(await job('2026-11-30T06:00:00Z').j.tick()).toBe('done'); // 07:00 CET
  });
});
