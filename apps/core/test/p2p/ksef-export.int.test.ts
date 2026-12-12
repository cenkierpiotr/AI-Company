// Wymaga Postgresa (ACOS_TEST_DATABASE_URL): eksport KSeF na prawdziwej bazie z migracja 0154.
import { FakeClock } from '@acos/testing';
import { formatIsoUtc, type ExportResult } from '@acos/ksef-read';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { KsefExportService, STALE_RUN_MS } from '../../src/p2p/ksef-export/service.js';
import { PgKsefExportStore, type StoredInvoice } from '../../src/p2p/ksef-export/store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const T0 = Date.parse('2026-12-02T09:00:00Z');
const H = 3_600_000;
const num = (i: number): string => `5260001246-20261201-${String(i).padStart(6, '0')}AB-CD`;
const inv = (i: number): StoredInvoice => ({ ksefNumber: num(i), xml: `<Faktura>${i}</Faktura>`, metadata: { ksefNumber: num(i) }, permanentStorageAt: formatIsoUtc(T0 - i * H) });
const result = (n: number): ExportResult => ({
  invoices: Array.from({ length: n }, (_, i) => ({ ksefNumber: num(i), xml: `<Faktura>${i}</Faktura>` })),
  metadata: Array.from({ length: n }, (_, i) => ({ ksefNumber: num(i), permanentStorageDate: formatIsoUtc(T0 - i * H) })),
  exports: 1,
  truncatedContinuations: 0,
});

let db: TestDb;
let pool: pg.Pool;
let store: PgKsefExportStore;

beforeAll(async () => {
  db = await createTestDb('ksef-export-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 6 });
  store = new PgKsefExportStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});
beforeEach(async () => {
  await pool.query('TRUNCATE ksef_export_invoices, ksef_export_runs CASCADE');
});

const win = (startedAt: number) => ({ windowFrom: formatIsoUtc(startedAt - H), windowTo: formatIsoUtc(startedAt), subjects: ['Subject2'], startedAt: formatIsoUtc(startedAt) });
const okPatch = { status: 'ok' as const, exports: 1, fetched: 0, imported: 0, duplicates: 0, errorCode: null, finishedAt: formatIsoUtc(T0 + 1000) };

function svc(clock: FakeClock, runner: () => Promise<ExportResult>, s = store): KsefExportService {
  return new KsefExportService({ clock, store: s, runner: async () => ({ run: runner }) });
}

describe('ksef-export na Postgresie', () => {
  it('idempotencja zapisu po numerze KSeF (powtorka i nakladka okien)', async () => {
    const id = await store.startRun(win(T0));
    expect(await store.saveInvoices(id, [inv(1), inv(2), inv(3)], formatIsoUtc(T0))).toEqual({ imported: 3, duplicates: 0 });
    expect(await store.saveInvoices(id, [inv(2), inv(3), inv(4)], formatIsoUtc(T0))).toEqual({ imported: 1, duplicates: 2 });
    expect(await store.saveInvoices(id, [inv(1), inv(1)], formatIsoUtc(T0))).toEqual({ imported: 0, duplicates: 2 });
    expect(await store.invoiceCount()).toBe(4);
    const row = await pool.query(`SELECT convert_from(xml, 'UTF8') AS xml, xml_sha256, permanent_storage_at FROM ksef_export_invoices WHERE ksef_number = $1`, [num(1)]);
    expect(row.rows[0]?.['xml']).toBe('<Faktura>1</Faktura>');
    expect(String(row.rows[0]?.['xml_sha256'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('serwis: dwa biegi z tym samym wynikiem nie dubluja faktur', async () => {
    const clock = new FakeClock(new Date(T0));
    const s = svc(clock, async () => result(3));
    const a = await s.runOnce();
    clock.advance(10 * 60_000);
    const b = await s.runOnce();
    expect(a.kind === 'done' && a.run).toMatchObject({ status: 'ok', imported: 3, duplicates: 0 });
    expect(b.kind === 'done' && b.run).toMatchObject({ status: 'ok', imported: 0, duplicates: 3 });
    expect(await store.invoiceCount()).toBe(3);
  });

  it('blokada: rownolegly start z dwoch instancji daje dokladnie jeden bieg', async () => {
    const clock = new FakeClock(new Date(T0));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow = async (): Promise<ExportResult> => {
      await gate;
      return result(1);
    };
    const a = svc(clock, slow, new PgKsefExportStore(pool));
    const b = svc(clock, slow, new PgKsefExportStore(pool));
    const c = svc(clock, slow, new PgKsefExportStore(pool));
    const all = Promise.all([a.runOnce(), b.runOnce(), c.runOnce()]);
    await new Promise((r) => setTimeout(r, 500));
    release();
    const outs = await all;
    expect(outs.filter((o) => o.kind === 'done')).toHaveLength(1);
    expect(outs.filter((o) => o.kind === 'skipped')).toHaveLength(2);
    expect((await store.recentRuns(10)).length).toBe(1);
  });

  it('blokada: trwajacy bieg (<2 h) blokuje kolejny, po zakonczeniu kolejny rusza', async () => {
    const clock = new FakeClock(new Date(T0));
    const blocking = await store.startRun(win(T0 - H));
    const s = svc(clock, async () => result(1));
    expect(await s.runOnce()).toEqual({ kind: 'skipped', reason: 'already_running' });
    await store.finishRun(blocking, okPatch);
    expect((await s.runOnce()).kind).toBe('done');
  });

  it('odzysk po porzuconym biegu (>2 h): nowy bieg rusza, stary oznaczony ABANDONED', async () => {
    const clock = new FakeClock(new Date(T0));
    const stale = await store.startRun(win(T0 - STALE_RUN_MS - 60_000));
    const out = await svc(clock, async () => result(2)).runOnce();
    expect(out.kind).toBe('done');
    const r = await pool.query('SELECT status, error_code, finished_at FROM ksef_export_runs WHERE id = $1', [stale]);
    expect(r.rows[0]).toMatchObject({ status: 'failed', error_code: 'ABANDONED' });
    expect(r.rows[0]?.['finished_at']).not.toBeNull();
    // Porzucony bieg nie wyznacza HWM.
    expect(await store.lastSuccessfulTo()).toBe(formatIsoUtc(T0));
  });

  it('zakres przyrostowy: HWM z ostatniego udanego biegu minus zakladka, failed nie przesuwa HWM', async () => {
    const clock = new FakeClock(new Date(T0));
    const windows: string[] = [];
    let fail = false;
    const s = new KsefExportService({
      clock,
      store,
      runner: async () => ({
        run: async () => {
          windows.push(formatIsoUtc(clock.nowMs()));
          if (fail) throw new Error('boom');
          return result(1);
        },
      }),
    });
    const first = await s.runOnce();
    expect(first.kind === 'done' && first.run.windowFrom).toBe(formatIsoUtc(T0 - 30 * 86_400_000));
    clock.advance(3 * H);
    const second = await s.runOnce();
    expect(second.kind === 'done' && second.run).toMatchObject({ windowFrom: formatIsoUtc(T0 - H), windowTo: formatIsoUtc(T0 + 3 * H) });
    clock.advance(H);
    fail = true;
    const third = await s.runOnce();
    expect(third.kind === 'done' && third.run).toMatchObject({ status: 'failed', errorCode: 'EXPORT_FAILED' });
    expect(await store.lastSuccessfulTo()).toBe(formatIsoUtc(T0 + 3 * H));
    clock.advance(H);
    fail = false;
    const fourth = await s.runOnce();
    expect(fourth.kind === 'done' && fourth.run.windowFrom).toBe(formatIsoUtc(T0 + 2 * H));
  });
});
