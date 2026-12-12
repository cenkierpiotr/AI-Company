import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeKsefExportServer, KsefApiSource, KsefExportRunner, SlidingWindowLimiter, formatIsoUtc, type FakeExportInvoice } from '@acos/ksef-read';
import { buildApp } from '../../src/app.js';
import { KsefExportLoop, KsefExportService, STALE_RUN_MS, WINDOW_CLOSED, capWindowTo, inWorkWindow, DEFAULT_EXPORT_CONFIG } from '../../src/p2p/ksef-export/service.js';
import { InMemoryKsefExportStore, PgKsefExportStore } from '../../src/p2p/ksef-export/store.js';
import { registerKsefExportRoutes } from '../../src/p2p/ksef-export/routes.js';
import { createKsefExport, isKsefExportEnabled, parseKsefExportConfig } from '../../src/p2p/ksef-export/wire.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const T0 = Date.parse('2026-12-02T09:00:00Z');

function invoices(n: number, from = T0 - 5 * 86_400_000): FakeExportInvoice[] {
  return Array.from({ length: n }, (_, i) => ({
    ksefNumber: `5260001246-20261201-${String(i).padStart(6, '0')}AB-CD`,
    xml: `<Faktura>${i}</Faktura>`,
    permanentStorageDate: formatIsoUtc(from + i * 3_600_000),
  }));
}

function setup(inv: FakeExportInvoice[]) {
  const clock = new FakeClock(new Date(T0));
  const server = new FakeKsefExportServer(privateKey, inv);
  const sleep = async (ms: number): Promise<void> => void clock.advance(ms);
  const api = new KsefApiSource({ transport: server, contextNip: '5260001246', ksefToken: 'syntetyczny-token', encrypt: () => 'enc', now: () => clock.now(), sleep });
  const limiter = new SlidingWindowLimiter({ nowMs: () => clock.nowMs(), sleep });
  const runner = new KsefExportRunner({ api, limiter, mfPublic: publicKey, download: server.download, sleep, pollIntervalMs: 1 });
  const store = new InMemoryKsefExportStore();
  const errors: unknown[] = [];
  const service = new KsefExportService({ clock, store, runner: async () => runner, onError: (e) => errors.push(e) });
  return { clock, server, store, service, errors };
}

describe('KsefExportService', () => {
  it('pierwszy bieg: okno od lookback do teraz, zapis faktur, HWM', async () => {
    const s = setup(invoices(3));
    const out = await s.service.runOnce();
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.run).toMatchObject({ status: 'ok', fetched: 3, imported: 3, duplicates: 0, windowTo: formatIsoUtc(T0), windowFrom: formatIsoUtc(T0 - 30 * 86_400_000) });
    expect(s.store.invoices.size).toBe(3);
    expect(await s.store.lastSuccessfulTo()).toBe(formatIsoUtc(T0));
  });

  it('drugi bieg: okno od HWM z zakladka, duplikaty nie sa zapisywane drugi raz (idempotencja)', async () => {
    // Trzy faktury w zakladce (ostatnie 40 min przed HWM), wiec drugi bieg widzi je ponownie.
    const s = setup(invoices(3, T0 - 40 * 60_000).map((i, k) => ({ ...i, permanentStorageDate: formatIsoUtc(T0 - (40 - k) * 60_000) })));
    await s.service.runOnce();
    s.clock.advance(3_600_000);
    const out = await s.service.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run.windowFrom).toBe(formatIsoUtc(T0 - 3_600_000));
    expect(out.run).toMatchObject({ status: 'ok', imported: 0, duplicates: 3 });
    expect(s.store.invoices.size).toBe(3);
  });

  it('blad: bieg failed z kodem, HWM bez zmian, brak zapisu', async () => {
    const s = setup([]);
    const bad = new KsefExportService({ clock: s.clock, store: s.store, runner: async () => { throw new Error('siec padla'); }, onError: (e) => s.errors.push(e) });
    const out = await bad.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'failed', errorCode: 'EXPORT_FAILED', imported: 0 });
    expect(await s.store.lastSuccessfulTo()).toBeNull();
    expect(s.errors).toHaveLength(1);
  });

  it('nie startuje rownolegle: w procesie i przy swiezym biegu innej instancji; stary bieg nie blokuje', async () => {
    const s = setup(invoices(1));
    const [a, b] = await Promise.all([s.service.runOnce(), s.service.runOnce()]);
    expect([a.kind, b.kind].sort()).toEqual(['done', 'skipped']);
    const other = new InMemoryKsefExportStore();
    await other.startRun({ windowFrom: formatIsoUtc(T0 - 1000), windowTo: formatIsoUtc(T0), subjects: ['Subject2'], startedAt: formatIsoUtc(T0 - 60_000) });
    const svc = new KsefExportService({ clock: s.clock, store: other, runner: async () => ({ run: async () => ({ invoices: [], metadata: [], exports: 0, truncatedContinuations: 0 }) }) });
    expect((await svc.runOnce()).kind).toBe('skipped');
    s.clock.advance(STALE_RUN_MS + 1000);
    expect((await svc.runOnce()).kind).toBe('done');
  });

  it('status zwraca HWM, licznik i ostatni bieg', async () => {
    const s = setup(invoices(2));
    await s.service.runOnce();
    expect(await s.service.status()).toMatchObject({ lastSuccessfulTo: formatIsoUtc(T0), invoices: 2, lastRun: { status: 'ok' } });
  });
});

describe('KsefExportLoop (cisza nocna)', () => {
  it('poza oknem 07:00-18:30 Warszawa nie uruchamia eksportu', async () => {
    const clock = new FakeClock(new Date('2026-12-02T18:30:00Z'));
    let runs = 0;
    const loop = new KsefExportLoop(clock, { runOnce: async () => (runs++, { kind: 'skipped', reason: 'already_running' } as const) });
    expect(await loop.tick()).toBe('outside_window');
    clock.set(new Date('2026-12-02T09:00:00Z'));
    expect(await loop.tick()).toBe('ran');
    expect(await loop.tick()).toBe('too_soon');
    expect(runs).toBe(1);
  });
});

describe('limit okien na uruchomienie (L-01)', () => {
  const DAY = 86_400_000;
  it('capWindowTo: obcina do maxTasksPerRun/podmioty okien po 100 dni, min. 1 okno', () => {
    expect(capWindowTo(0, 3650 * DAY, 1, 20)).toBe(20 * 100 * DAY);
    expect(capWindowTo(0, 3650 * DAY, 2, 20)).toBe(10 * 100 * DAY);
    expect(capWindowTo(0, 3650 * DAY, 4, 2)).toBe(100 * DAY);
    expect(capWindowTo(0, 30 * DAY, 1, 20)).toBe(30 * DAY);
  });
  it('bieg z duzym lookbackiem jest ograniczony, kolejny nadrabia od HWM', async () => {
    const s = setup([]);
    const svc = new KsefExportService({ clock: s.clock, store: s.store, runner: s.service['d'].runner, config: { ...DEFAULT_EXPORT_CONFIG, initialLookbackDays: 3650, maxTasksPerRun: 2 } });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run.exports).toBeLessThanOrEqual(2);
    expect(out.run.windowFrom).toBe(formatIsoUtc(T0 - 3650 * DAY));
    expect(Date.parse(out.run.windowTo)).toBe(T0 - 3650 * DAY + 2 * 100 * DAY);
    const hwm1 = await s.store.lastSuccessfulTo();
    s.clock.advance(3_600_000);
    const out2 = await svc.runOnce();
    if (out2.kind !== 'done') throw new Error('oczekiwano done');
    expect(Date.parse(out2.run.windowFrom)).toBe(Date.parse(hwm1 as string) - 3_600_000);
  });
  it('env: KSEF_EXPORT_MAX_TASKS_PER_RUN z walidacja', () => {
    expect(parseKsefExportConfig({ KSEF_EXPORT_MAX_TASKS_PER_RUN: '5' }).maxTasksPerRun).toBe(5);
    expect(parseKsefExportConfig({ KSEF_EXPORT_MAX_TASKS_PER_RUN: '0' }).maxTasksPerRun).toBe(5);
    expect(parseKsefExportConfig({}).maxTasksPerRun).toBe(5);
  });
  it('Pg tryStartRun: jedna instrukcja z advisory lock i NOT EXISTS (pkt 4 zamkniety)', async () => {
    const texts: string[] = [];
    const db = { query: async (t: string) => { texts.push(t); return { rows: [] }; } };
    expect(await new PgKsefExportStore(db).tryStartRun({ windowFrom: 'a', windowTo: 'b', subjects: [], startedAt: 'c' }, 'd')).toBeNull();
    expect(texts.some((t) => /pg_try_advisory_xact_lock/.test(t) && /NOT EXISTS/.test(t))).toBe(true);
  });
  it('rownolegly start: dokladnie jeden bieg running (in-memory)', async () => {
    const store = new InMemoryKsefExportStore();
    const r = { windowFrom: '2026-12-01T00:00:00.000Z', windowTo: '2026-12-02T00:00:00.000Z', subjects: [], startedAt: '2026-12-04T10:00:00.000Z' };
    const ids = await Promise.all(Array.from({ length: 8 }, () => store.tryStartRun(r, '2026-12-04T08:00:00.000Z')));
    expect(ids.filter((x) => x !== null)).toHaveLength(1);
    expect([...store.runs.values()].filter((x) => x.status === 'running')).toHaveLength(1);
  });
  it('Pg tryStartRun: naruszenie unikalnego indeksu (23505) = inny bieg trwa, inne bledy lecą dalej', async () => {
    const conflict = { query: async (t: string) => { if (/^\s*INSERT/.test(t)) throw Object.assign(new Error('dup'), { code: '23505' }); return { rows: [] }; } };
    expect(await new PgKsefExportStore(conflict).tryStartRun({ windowFrom: 'a', windowTo: 'b', subjects: [], startedAt: 'c' }, 'd')).toBeNull();
    const broken = { query: async (t: string) => { if (/^\s*INSERT/.test(t)) throw Object.assign(new Error('boom'), { code: '08006' }); return { rows: [] }; } };
    await expect(new PgKsefExportStore(broken).tryStartRun({ windowFrom: 'a', windowTo: 'b', subjects: [], startedAt: 'c' }, 'd')).rejects.toThrow('boom');
  });
});

describe('PgKsefExportStore (atrapa Queryable)', () => {
  it('zapis faktury idempotentny: ON CONFLICT DO NOTHING, liczy nowe i duplikaty', async () => {
    const calls: { text: string; params: unknown[] | undefined }[] = [];
    const seen = new Set<string>();
    const db = {
      query: async (text: string, params?: unknown[]) => {
        calls.push({ text, params });
        if (text.includes('INSERT INTO ksef_export_invoices')) {
          const k = String(params?.[0]);
          if (seen.has(k)) return { rows: [] };
          seen.add(k);
          return { rows: [{ ksef_number: k }] };
        }
        return { rows: [] };
      },
    };
    const st = new PgKsefExportStore(db);
    const inv = { ksefNumber: '5260001246-20261201-000001AB-CD', xml: '<F/>', metadata: {}, permanentStorageAt: null };
    expect(await st.saveInvoices('r1', [inv, inv], 'now')).toEqual({ imported: 1, duplicates: 1 });
    expect(calls.every((c) => /ON CONFLICT \(ksef_number\) DO NOTHING/.test(c.text))).toBe(true);
    expect(Buffer.isBuffer(calls[0]?.params?.[1])).toBe(true);
  });
});

describe('wire: flaga env', () => {
  const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(T0)) };
  it('domyslnie wylaczony', () => {
    expect(isKsefExportEnabled({})).toBe(false);
    expect(isKsefExportEnabled({ KSEF_EXPORT_ENABLED: 'true' })).toBe(false);
    expect(createKsefExport({ ...base, env: {} })).toBeUndefined();
  });
  it('wlaczony tylko dla 1; konfiguracja z env z bezpiecznymi domyslnymi', () => {
    expect(createKsefExport({ ...base, env: { KSEF_EXPORT_ENABLED: '1' }, store: new InMemoryKsefExportStore() })).toBeDefined();
    expect(parseKsefExportConfig({ KSEF_EXPORT_SUBJECTS: 'Subject1, Zly ,Subject2', KSEF_EXPORT_LOOKBACK_DAYS: '90' })).toMatchObject({ subjectTypes: ['Subject1', 'Subject2'], initialLookbackDays: 90 });
    expect(parseKsefExportConfig({ KSEF_EXPORT_LOOKBACK_DAYS: '-5' })).toMatchObject({ subjectTypes: ['Subject2'], initialLookbackDays: 30 });
  });
});

describe('trasy statusu', () => {
  const mk = async (enabled: boolean, role: 'admin' | 'viewer' | 'compliance' | null) => {
    const s = setup(invoices(2));
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) =>
        registerKsefExportRoutes(a, { ...(enabled ? { service: s.service } : {}), authenticate: async () => (role ? { id: 'p1', role } : undefined) }),
    });
    return { app, s };
  };
  it('401 bez uwierzytelnienia, 403 dla compliance', async () => {
    expect((await (await mk(true, null)).app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/status' })).statusCode).toBe(401);
    expect((await (await mk(true, 'compliance')).app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/status' })).statusCode).toBe(403);
  });
  it('wylaczony: status enabled=false, reczny bieg 409', async () => {
    const { app } = await mk(false, 'admin');
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/status' })).json()).toEqual({ enabled: false });
    expect((await app.inject({ method: 'POST', url: '/api/v1/p2p/ksef-export/run' })).statusCode).toBe(409);
  });
  it('admin uruchamia reczny bieg, viewer czyta status i historie, ale nie uruchamia', async () => {
    const { app } = await mk(true, 'admin');
    const run = await app.inject({ method: 'POST', url: '/api/v1/p2p/ksef-export/run' });
    expect(run.statusCode).toBe(200);
    expect(run.json()).toMatchObject({ ok: true, run: { imported: 2 } });
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/status' })).json()).toMatchObject({ enabled: true, invoices: 2 });
    expect((await app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/runs?limit=5' })).json().runs).toHaveLength(1);
    const v = await mk(true, 'viewer');
    expect((await v.app.inject({ method: 'POST', url: '/api/v1/p2p/ksef-export/run' })).statusCode).toBe(403);
    expect((await v.app.inject({ method: 'GET', url: '/api/v1/p2p/ksef-export/status' })).statusCode).toBe(200);
  });
});

describe('guard konca okna pracy wewnatrz biegu (M-01)', () => {
  const DAY = 86_400_000;
  const mkRunner = (clock: FakeClock, advanceMs: number, calls: string[]) => async () => ({
    run: async (plan: { tasks: { from: string; to: string }[] }) => {
      calls.push(plan.tasks[0]?.from ?? '');
      clock.advance(advanceMs);
      return { invoices: [], metadata: [], exports: plan.tasks.length, truncatedContinuations: 0 };
    },
  });

  it('inWorkWindow: 07:00-18:30 Warszawa (zima UTC+1)', () => {
    expect(inWorkWindow(Date.parse('2026-12-02T05:59:00Z'))).toBe(false);
    expect(inWorkWindow(Date.parse('2026-12-02T06:00:00Z'))).toBe(true);
    expect(inWorkWindow(Date.parse('2026-12-02T17:30:00Z'))).toBe(true);
    expect(inWorkWindow(Date.parse('2026-12-02T17:31:00Z'))).toBe(false);
  });

  it('inWorkWindow: zmiana czasu (DST) 29.03 i 25.10 liczona w Europe/Warsaw', () => {
    // 29.03.2026: po zmianie UTC+2, 07:00 lokalnie = 05:00Z; 18:30 = 16:30Z
    expect(inWorkWindow(Date.parse('2026-03-29T04:59:00Z'))).toBe(false);
    expect(inWorkWindow(Date.parse('2026-03-29T05:00:00Z'))).toBe(true);
    expect(inWorkWindow(Date.parse('2026-03-29T16:31:00Z'))).toBe(false);
    // 25.10.2026: po zmianie UTC+1, 07:00 lokalnie = 06:00Z; 18:30 = 17:30Z
    expect(inWorkWindow(Date.parse('2026-10-25T05:59:00Z'))).toBe(false);
    expect(inWorkWindow(Date.parse('2026-10-25T06:00:00Z'))).toBe(true);
    expect(inWorkWindow(Date.parse('2026-10-25T17:31:00Z'))).toBe(false);
  });

  it('bieg konczy sie czysto po przekroczeniu 18:30: HWM = koniec ostatniego ukonczonego okna, reszta w kolejnym oknie', async () => {
    const clock = new FakeClock(new Date('2026-12-02T17:00:00Z')); // 18:00 Warszawa
    const store = new InMemoryKsefExportStore();
    const calls: string[] = [];
    const svc = new KsefExportService({ clock, store, runner: mkRunner(clock, 20 * 60_000, calls), config: { ...DEFAULT_EXPORT_CONFIG, initialLookbackDays: 250, maxTasksPerRun: 5 } });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(calls).toHaveLength(2); // 18:00 i 18:20 w oknie, o 18:40 guard przerywa
    expect(out.run).toMatchObject({ status: 'ok', exports: 2 });
    const from = Date.parse(out.run.windowFrom);
    expect(Date.parse(out.run.windowTo)).toBe(from + 2 * 100 * DAY);
    expect(await store.lastSuccessfulTo()).toBe(out.run.windowTo);
    // kolejny dzien: wznowienie od HWM (z zakladka)
    clock.set(new Date('2026-12-03T09:00:00Z'));
    const out2 = await svc.runOnce();
    if (out2.kind !== 'done') throw new Error('oczekiwano done');
    expect(Date.parse(out2.run.windowFrom)).toBe(Date.parse(out.run.windowTo) - 3_600_000);
  });

  it('start poza oknem: zero zadan, bieg failed/WINDOW_CLOSED, HWM bez zmian', async () => {
    const clock = new FakeClock(new Date('2026-12-02T18:00:00Z')); // 19:00 Warszawa
    const store = new InMemoryKsefExportStore();
    const calls: string[] = [];
    const svc = new KsefExportService({ clock, store, runner: mkRunner(clock, 0, calls) });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(calls).toHaveLength(0);
    expect(out.run).toMatchObject({ status: 'failed', errorCode: WINDOW_CLOSED });
    expect(await store.lastSuccessfulTo()).toBeNull();
  });

  it('guard w srodku runner.run: koniec okna pracy przerywa miedzy zadaniami, bez przesuniecia HWM za nieukonczone okno', async () => {
    const clock = new FakeClock(new Date('2026-12-02T17:29:00Z')); // 18:29 Warszawa
    const store = new InMemoryKsefExportStore();
    const svc = new KsefExportService({
      clock,
      store,
      runner: async () => ({
        run: async (plan: { tasks: unknown[] }, opts?: { shouldContinue?: () => boolean }) => {
          clock.advance(2 * 60_000); // 18:31, po zamknieciu okna, w srodku runnera
          return { invoices: [{ ksefNumber: 'A-1', xml: '<x/>' }], metadata: [{ ksefNumber: 'A-1' }], exports: plan.tasks.length, truncatedContinuations: 0, ...(opts?.shouldContinue?.() ? {} : { interrupted: true }) };
        },
      }),
      config: { ...DEFAULT_EXPORT_CONFIG, initialLookbackDays: 250, maxTasksPerRun: 5 },
    });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'failed', errorCode: WINDOW_CLOSED, imported: 1 });
    expect(store.invoices.size).toBe(1); // zapisane przed przerwaniem
    expect(await store.lastSuccessfulTo()).toBeNull();
  });

  it('prawdziwy runner: shouldContinue=false przerywa czysto (interrupted, zero zapytan)', async () => {
    const s = setup(invoices(2));
    const runner = new KsefExportRunner({
      api: { request: async () => { throw new Error('nie powinno byc wywolane'); } },
      limiter: new SlidingWindowLimiter({ nowMs: () => s.clock.nowMs(), sleep: async () => undefined }),
      mfPublic: publicKey,
      download: s.server.download,
      sleep: async () => undefined,
    });
    const plan = { tasks: [{ subjectType: 'Subject2', dateType: 'PermanentStorage', from: formatIsoUtc(T0 - 3_600_000), to: formatIsoUtc(T0) }] } as never;
    const r = await runner.run(plan, { shouldContinue: () => false });
    expect(r).toMatchObject({ interrupted: true, exports: 0, invoices: [] });
  });

  it('blad pozniejszego okna zachowuje postep: ukonczone okno daje HWM i zapis, bieg ok z kodem bledu', async () => {
    const clock = new FakeClock(new Date('2026-12-02T09:00:00Z'));
    const store = new InMemoryKsefExportStore();
    let n = 0;
    const svc = new KsefExportService({
      clock,
      store,
      runner: async () => ({
        run: async (plan: { tasks: unknown[] }) => {
          if (++n === 2) throw new Error('okno 2 padlo');
          return { invoices: [{ ksefNumber: 'B-1', xml: '<x/>' }], metadata: [{ ksefNumber: 'B-1' }], exports: plan.tasks.length, truncatedContinuations: 0 };
        },
      }),
      config: { ...DEFAULT_EXPORT_CONFIG, initialLookbackDays: 250, maxTasksPerRun: 5 },
    });
    const out = await svc.runOnce();
    if (out.kind !== 'done') throw new Error('oczekiwano done');
    expect(out.run).toMatchObject({ status: 'ok', errorCode: 'EXPORT_FAILED', imported: 1, exports: 1 });
    expect(Date.parse(out.run.windowTo)).toBe(Date.parse(out.run.windowFrom) + 100 * DAY);
    expect(await store.lastSuccessfulTo()).toBe(out.run.windowTo);
    expect(store.invoices.size).toBe(1);
  });

  it('getRun: znajduje bieg po id (bez recentRuns(5)), null dla nieznanego; Pg getRun i windowTo w finishRun', async () => {
    const store = new InMemoryKsefExportStore();
    const ids: string[] = [];
    for (let i = 0; i < 8; i++) ids.push(await store.startRun({ windowFrom: 'a', windowTo: 'b', subjects: [], startedAt: formatIsoUtc(T0 + i) }));
    expect((await store.getRun(ids[0] as string))?.id).toBe(ids[0]);
    expect(await store.getRun('brak')).toBeNull();
    const calls: { sql: string; params: unknown[] }[] = [];
    const pg = new PgKsefExportStore({
      query: async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params: params ?? [] });
        return { rows: sql.startsWith('SELECT * FROM ksef_export_runs WHERE id') ? [{ id: 'r1', status: 'ok', window_from: 'f', window_to: 't', subjects: ['Subject2'], exports: 1, fetched: 0, imported: 0, duplicates: 0, started_at: 's', finished_at: null }] : [] };
      },
    } as never);
    expect((await pg.getRun('r1'))?.id).toBe('r1');
    expect(await pg.getRun('r2')).not.toBeNull();
    await pg.finishRun('r1', { status: 'ok', exports: 1, fetched: 0, imported: 0, duplicates: 0, errorCode: null, finishedAt: 'x', windowTo: 'w' });
    expect(calls.at(-1)?.sql).toContain('COALESCE($9, window_to)');
    expect(calls.at(-1)?.params.at(-1)).toBe('w');
  });
});
