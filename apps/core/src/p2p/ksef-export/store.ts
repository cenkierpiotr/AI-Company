import { createHash, randomUUID } from 'node:crypto';
import type { Queryable } from '../../safety/counter-store.js';

export interface StoredInvoice {
  ksefNumber: string;
  xml: string;
  metadata: Record<string, unknown>;
  /** ISO-8601 UTC z metadanych KSeF (permanentStorageDate), jesli jest. */
  permanentStorageAt: string | null;
}

export type RunStatus = 'running' | 'ok' | 'failed';

export interface RunRecord {
  id: string;
  status: RunStatus;
  windowFrom: string;
  windowTo: string;
  subjects: string[];
  exports: number;
  fetched: number;
  imported: number;
  duplicates: number;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface RunResultPatch {
  status: 'ok' | 'failed';
  exports: number;
  fetched: number;
  imported: number;
  duplicates: number;
  errorCode: string | null;
  finishedAt: string;
  /** Skrocenie okna biegu przerwanego guardem konca okna pracy (HWM = koniec ostatniego ukonczonego okna). */
  windowTo?: string;
}

export interface KsefExportStore {
  startRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }): Promise<string>;
  finishRun(id: string, patch: RunResultPatch): Promise<void>;
  /** Idempotentny zapis po numerze KSeF; zwraca liczbe nowych i duplikatow. */
  saveInvoices(runId: string, invoices: readonly StoredInvoice[], importedAt: string): Promise<{ imported: number; duplicates: number }>;
  /** Koniec okna ostatniego udanego uruchomienia (HWM) albo null. */
  lastSuccessfulTo(): Promise<string | null>;
  /**
   * Atomowy start: tworzy bieg tylko gdy nie trwa inny rozpoczety po `staleBeforeIso` (zwraca null, gdy trwa).
   * Starsze biegi 'running' (porzucone) sa zamykane jako failed/ABANDONED.
   */
  tryStartRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }, staleBeforeIso: string): Promise<string | null>;
  /** Czy trwa uruchomienie rozpoczete po `sinceIso` (ochrona przed rownoleglymi instancjami). */
  hasRunningSince(sinceIso: string): Promise<boolean>;
  recentRuns(limit: number): Promise<RunRecord[]>;
  getRun(id: string): Promise<RunRecord | null>;
  invoiceCount(): Promise<number>;
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export class InMemoryKsefExportStore implements KsefExportStore {
  readonly runs = new Map<string, RunRecord>();
  readonly invoices = new Map<string, StoredInvoice & { runId: string; importedAt: string }>();

  async startRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }): Promise<string> {
    const id = randomUUID();
    this.runs.set(id, { id, status: 'running', ...r, exports: 0, fetched: 0, imported: 0, duplicates: 0, errorCode: null, finishedAt: null });
    return id;
  }
  async tryStartRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }, staleBeforeIso: string): Promise<string | null> {
    // Bez await miedzy sprawdzeniem a wstawieniem: odpowiednik unikalnego indeksu czesciowego (jeden bieg 'running').
    const stale = Date.parse(staleBeforeIso);
    if ([...this.runs.values()].some((x) => x.status === 'running' && Date.parse(x.startedAt) >= stale)) return null;
    for (const [id, run] of this.runs) {
      if (run.status === 'running') this.runs.set(id, { ...run, status: 'failed', errorCode: 'ABANDONED', finishedAt: r.startedAt });
    }
    const id = randomUUID();
    this.runs.set(id, { id, status: 'running', ...r, exports: 0, fetched: 0, imported: 0, duplicates: 0, errorCode: null, finishedAt: null });
    return id;
  }
  async finishRun(id: string, p: RunResultPatch): Promise<void> {
    const cur = this.runs.get(id);
    if (!cur) throw new Error(`brak uruchomienia ${id}`);
    this.runs.set(id, { ...cur, ...p });
  }
  async saveInvoices(runId: string, invoices: readonly StoredInvoice[], importedAt: string): Promise<{ imported: number; duplicates: number }> {
    let imported = 0;
    for (const i of invoices) {
      if (this.invoices.has(i.ksefNumber)) continue;
      this.invoices.set(i.ksefNumber, { ...i, runId, importedAt });
      imported++;
    }
    return { imported, duplicates: invoices.length - imported };
  }
  async lastSuccessfulTo(): Promise<string | null> {
    const ok = [...this.runs.values()].filter((r) => r.status === 'ok').map((r) => r.windowTo);
    return ok.length ? ok.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null;
  }
  async hasRunningSince(sinceIso: string): Promise<boolean> {
    return [...this.runs.values()].some((r) => r.status === 'running' && Date.parse(r.startedAt) >= Date.parse(sinceIso));
  }
  async recentRuns(limit: number): Promise<RunRecord[]> {
    return [...this.runs.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, limit);
  }
  async getRun(id: string): Promise<RunRecord | null> {
    return this.runs.get(id) ?? null;
  }
  async invoiceCount(): Promise<number> {
    return this.invoices.size;
  }
}

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

const asRun = (r: Record<string, unknown>): RunRecord => ({
  id: String(r['id']),
  status: r['status'] as RunStatus,
  windowFrom: iso(r['window_from']) as string,
  windowTo: iso(r['window_to']) as string,
  subjects: Array.isArray(r['subjects']) ? (r['subjects'] as unknown[]).map(String) : [],
  exports: Number(r['exports']),
  fetched: Number(r['fetched']),
  imported: Number(r['imported']),
  duplicates: Number(r['duplicates']),
  errorCode: (r['error_code'] as string | null) ?? null,
  startedAt: iso(r['started_at']) as string,
  finishedAt: iso(r['finished_at']),
});

/** Implementacja Pg (tabele z migracji 0154); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgKsefExportStore implements KsefExportStore {
  constructor(private readonly db: Queryable) {}

  async startRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }): Promise<string> {
    const res = await this.db.query(
      `INSERT INTO ksef_export_runs (window_from, window_to, subjects, started_at) VALUES ($1, $2, $3::jsonb, $4) RETURNING id`,
      [r.windowFrom, r.windowTo, JSON.stringify(r.subjects), r.startedAt],
    );
    return String(res.rows[0]?.['id']);
  }

  async tryStartRun(r: { windowFrom: string; windowTo: string; subjects: string[]; startedAt: string }, staleBeforeIso: string): Promise<string | null> {
    await this.db.query(
      `UPDATE ksef_export_runs SET status='failed', error_code='ABANDONED', finished_at=$2 WHERE status='running' AND started_at < $1`,
      [staleBeforeIso, r.startedAt],
    );
    // Blokada doradcza + NOT EXISTS ogranicza wyscig; pelna atomowosc daje unikalny indeks czesciowy (migracja 0159):
    // przegrany wyscig konczy sie 23505, co traktujemy jak "inny bieg trwa".
    let res;
    try {
      res = await this.db.query(
      `INSERT INTO ksef_export_runs (window_from, window_to, subjects, started_at)
       SELECT $1, $2, $3::jsonb, $4
       WHERE pg_try_advisory_xact_lock(hashtext('ksef_export_runs'))
         AND NOT EXISTS (SELECT 1 FROM ksef_export_runs WHERE status = 'running' AND started_at >= $5)
       RETURNING id`,
      [r.windowFrom, r.windowTo, JSON.stringify(r.subjects), r.startedAt, staleBeforeIso],
      );
    } catch (e) {
      if ((e as { code?: string }).code === '23505') return null;
      throw e;
    }
    return res.rows.length > 0 ? String(res.rows[0]?.['id']) : null;
  }

  async finishRun(id: string, p: RunResultPatch): Promise<void> {
    await this.db.query(
      `UPDATE ksef_export_runs SET status=$2, exports=$3, fetched=$4, imported=$5, duplicates=$6, error_code=$7, finished_at=$8, window_to=COALESCE($9, window_to) WHERE id=$1`,
      [id, p.status, p.exports, p.fetched, p.imported, p.duplicates, p.errorCode, p.finishedAt, p.windowTo ?? null],
    );
  }

  async saveInvoices(runId: string, invoices: readonly StoredInvoice[], importedAt: string): Promise<{ imported: number; duplicates: number }> {
    let imported = 0;
    for (const i of invoices) {
      const r = await this.db.query(
        `INSERT INTO ksef_export_invoices (ksef_number, xml, xml_sha256, metadata, permanent_storage_at, run_id, imported_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7) ON CONFLICT (ksef_number) DO NOTHING RETURNING ksef_number`,
        [i.ksefNumber, Buffer.from(i.xml, 'utf8'), sha256(i.xml), JSON.stringify(i.metadata), i.permanentStorageAt, runId, importedAt],
      );
      if (r.rows.length > 0) imported++;
    }
    return { imported, duplicates: invoices.length - imported };
  }

  async lastSuccessfulTo(): Promise<string | null> {
    const r = await this.db.query(`SELECT max(window_to) AS hwm FROM ksef_export_runs WHERE status = 'ok'`);
    return iso(r.rows[0]?.['hwm']);
  }

  async hasRunningSince(sinceIso: string): Promise<boolean> {
    const r = await this.db.query(`SELECT 1 FROM ksef_export_runs WHERE status = 'running' AND started_at >= $1 LIMIT 1`, [sinceIso]);
    return r.rows.length > 0;
  }

  async recentRuns(limit: number): Promise<RunRecord[]> {
    const r = await this.db.query('SELECT * FROM ksef_export_runs ORDER BY started_at DESC LIMIT $1', [limit]);
    return r.rows.map(asRun);
  }

  async getRun(id: string): Promise<RunRecord | null> {
    const r = await this.db.query('SELECT * FROM ksef_export_runs WHERE id = $1', [id]);
    const row = r.rows[0];
    return row ? asRun(row) : null;
  }

  async invoiceCount(): Promise<number> {
    const r = await this.db.query('SELECT count(*)::int AS n FROM ksef_export_invoices');
    return Number(r.rows[0]?.['n'] ?? 0);
  }
}
