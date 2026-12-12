// Chaos (fala 45): syntetyczny bieg eksportu KSeF na REALNYM magazynie Postgres (PgKsefExportStore, KsefExportService),
// bez sieci do KSeF (staging nie ma poswiadczen). Wyzwalacz dla infra/ops/chaos (CHAOS_KSEF_TRIGGER):
//   docker exec acos-staging-core node dist/chaos/ksef-run.js
// Dziala tylko przy ACOS_CHAOS_SYNTHETIC=1 (ustawiane wylacznie w docker-compose.staging.yml). Numery KSeF i klucze idempotencji sa
// deterministyczne, wiec powtorzony bieg (po restarcie) daje duplikaty zliczone w `duplicates`, nigdy zdublowane wiersze.
// Kazdy bieg zapisuje tez ksef_submissions (pending -> sent); wiersze porzucone w stanie pending (crash) wznawia nastepny bieg.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { ExportResult, ExportRunOptions, planExports } from '@acos/ksef-read';
import { SystemClock, type Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import { KsefExportService, DEFAULT_EXPORT_CONFIG } from '../p2p/ksef-export/service.js';
import { PgKsefExportStore } from '../p2p/ksef-export/store.js';

type Plan = ReturnType<typeof planExports>;
export interface ChaosKsefOptions {
  invoicesPerTask: number;
  stepMs: number;
  sleep?: (ms: number) => Promise<void>;
  /** Wiek (s), po ktorym 'running'/'pending' uznajemy za porzucone; CLI po zdobyciu locka ustawia 0. */
  orphanAgeSeconds?: number;
  /** Test: zegar (domyslnie SystemClock). */
  clock?: Clock;
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Numer KSeF zalezy tylko od okna, podmiotu i pozycji: ten sam plan daje te same numery. */
export function chaosKsefNumber(task: { subjectType: string; from: string }, i: number): string {
  return `CHAOS-${task.subjectType}-${task.from.slice(0, 10).replace(/-/g, '')}-${String(i).padStart(4, '0')}`;
}

/** Wykonawca eksportu bez sieci: zwraca deterministyczne faktury, z opoznieniem `stepMs` miedzy pozycjami (okno na zaklocenie). */
export function createSyntheticRunner(db: Queryable, o: ChaosKsefOptions): () => Promise<{ run(plan: Plan, opts?: ExportRunOptions): Promise<ExportResult> }> {
  const sleep = o.sleep ?? defaultSleep;
  return async () => ({
    async run(plan, opts = {}) {
      const go = opts.shouldContinue ?? (() => true);
      const invoices: ExportResult['invoices'] = [];
      const metadata: ExportResult['metadata'] = [];
      for (const task of plan.tasks) {
        for (let i = 1; i <= o.invoicesPerTask; i++) {
          if (!go()) return { invoices, metadata, exports: plan.tasks.length, truncatedContinuations: 0, interrupted: true };
          const ksefNumber = chaosKsefNumber(task, i);
          invoices.push({ ksefNumber, xml: `<Faktura chaos="1" nr="${ksefNumber}"/>` });
          metadata.push({ ksefNumber, permanentStorageDate: task.to });
          // Zgloszenie wysylki: pending, po chwili sent (idempotentnie po kluczu).
          const key = sha(`chaos-ksef-${ksefNumber}`);
          await db.query(
            `INSERT INTO ksef_submissions (invoice_id, idempotency_key, approved_by) VALUES (md5($1)::uuid, $2, md5('chaos-approver')::uuid)
             ON CONFLICT (idempotency_key) DO NOTHING`,
            [`chaos-inv-${ksefNumber}`, key],
          );
          await sleep(o.stepMs);
          await db.query(`UPDATE ksef_submissions SET status = 'sent', updated_at = now() WHERE idempotency_key = $1 AND status = 'pending'`, [key]);
        }
      }
      return { invoices, metadata, exports: plan.tasks.length, truncatedContinuations: 0 };
    },
  });
}

/** Wznowienie po awarii: syntetyczne zgloszenia porzucone w pending (starsze niz 30 s) dostaja status sent. */
export async function recoverPendingSubmissions(db: Queryable, ageSeconds = 30): Promise<number> {
  const r = await db.query(
    `UPDATE ksef_submissions SET status = 'sent', updated_at = now()
     WHERE status = 'pending' AND approved_by = md5('chaos-approver')::uuid AND created_at < now() - ($1 || ' seconds')::interval
     RETURNING 1`,
    [String(ageSeconds)],
  );
  return r.rows.length;
}

/** Klucz advisory lock: trzyma go zywy proces ksef-run (sesyjny, zwalniany przy zerwaniu polaczenia, np. restart core lub Postgresa). */
export const CHAOS_LOCK_KEY = 727_001;

/** Bieg przerwany awaria (restart core) zostaje w 'running' i blokuje kolejne na 2 h: zamykamy go jako failed/ABANDONED po `ageSeconds`. */
export async function abandonStaleRuns(db: Queryable, ageSeconds = 60): Promise<number> {
  const r = await db.query(
    `UPDATE ksef_export_runs SET status = 'failed', error_code = 'ABANDONED', finished_at = now()
     WHERE status = 'running' AND started_at < now() - ($1 || ' seconds')::interval RETURNING 1`,
    [String(ageSeconds)],
  );
  return r.rows.length;
}

export async function runKsefChaos(db: Queryable, o: ChaosKsefOptions): Promise<{ outcome: string; imported: number; duplicates: number; recovered: number }> {
  // Zywy poprzedni proces nie istnieje (lock wolny), wiec wszystko co 'running' i 'pending' jest porzucone: odzysk bez czekania.
  const recovered = (await recoverPendingSubmissions(db, o.orphanAgeSeconds ?? 30)) + (await abandonStaleRuns(db, o.orphanAgeSeconds ?? 60));
  const service = new KsefExportService({
    clock: o.clock ?? new SystemClock(),
    store: new PgKsefExportStore(db),
    runner: createSyntheticRunner(db, o),
    config: { ...DEFAULT_EXPORT_CONFIG, maxTasksPerRun: 1 },
    onError: (e) => console.error(`ksef-run: ${e instanceof Error ? e.message : String(e)}`),
  });
  const out = await service.runOnce();
  if (out.kind === 'skipped') return { outcome: `skipped:${out.reason}`, imported: 0, duplicates: 0, recovered };
  return { outcome: `${out.run.status}${out.run.errorCode ? `:${out.run.errorCode}` : ''}`, imported: out.run.imported, duplicates: out.run.duplicates, recovered };
}

async function cli(): Promise<void> {
  if (process.env['ACOS_CHAOS_SYNTHETIC'] !== '1') throw new Error('ksef-run: wymaga ACOS_CHAOS_SYNTHETIC=1 (tylko staging)');
  const { default: pg } = await import('pg');
  const { readFileSync } = await import('node:fs');
  const need = (n: string): string => {
    const v = process.env[n];
    if (!v) throw new Error(`Brak zmiennej ${n}`);
    return v;
  };
  const pool = new pg.Pool({ host: need('POSTGRES_HOST'), user: need('POSTGRES_USER'), database: need('POSTGRES_DB'), password: readFileSync(need('POSTGRES_PASSWORD_FILE'), 'utf8').trim(), max: 2 });
  pool.on('error', (e) => console.error(`pg pool: ${e.message}`));
  // Sesyjny advisory lock na jednym polaczeniu: martwy proces (restart core/Postgresa) zwalnia go sam.
  const lockClient = await pool.connect();
  lockClient.on('error', () => undefined);
  try {
    const got = (await lockClient.query('SELECT pg_try_advisory_lock($1) AS ok', [CHAOS_LOCK_KEY])).rows[0]?.['ok'] === true;
    if (!got) {
      console.log(JSON.stringify({ outcome: 'skipped:live_run', imported: 0, duplicates: 0, recovered: 0 }));
      return;
    }
    const r = await runKsefChaos(pool, {
      orphanAgeSeconds: 0,
      invoicesPerTask: Number(process.env['CHAOS_KSEF_INVOICES'] ?? 40),
      stepMs: Number(process.env['CHAOS_KSEF_STEP_MS'] ?? 500),
    });
    console.log(JSON.stringify(r));
    if (!r.outcome.startsWith('ok') && !r.outcome.startsWith('skipped')) process.exitCode = 1;
  } finally {
    lockClient.release(true);
    await pool.end().catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  });
}
