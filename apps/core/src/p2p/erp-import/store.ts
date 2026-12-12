import { randomUUID } from 'node:crypto';
import type { ErpProviderId, GoodsReceipt, ImportedKeyStore, ImportSink, PurchaseOrder } from '@acos/erp-adapter';
import type { Queryable } from '../../safety/counter-store.js';

export type ErpRunStatus = 'running' | 'ok' | 'partial' | 'failed';

export interface ErpRunRecord {
  id: string;
  status: ErpRunStatus;
  provider: ErpProviderId;
  since: string;
  fetched: number;
  imported: number;
  duplicates: number;
  failures: number;
  /** Rekordy odlozone do kwarantanny w tym biegu (nie blokuja HWM). */
  quarantined: number;
  retries: number;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface ErpRunResultPatch {
  status: 'ok' | 'partial' | 'failed';
  fetched: number;
  imported: number;
  duplicates: number;
  failures: number;
  quarantined?: number;
  retries: number;
  errorCode: string | null;
  finishedAt: string;
}

export type QuarantineStatus = 'quarantined' | 'released' | 'rejected' | 'resolved';

export interface QuarantineRecord {
  externalKey: string;
  provider: ErpProviderId;
  kind: 'purchase_order' | 'goods_receipt';
  status: QuarantineStatus;
  reasonCode: string;
  attempts: number;
  runId: string;
  runSince: string;
  firstSeenAt: string;
  lastSeenAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface QuarantineCandidate {
  externalKey: string;
  kind: 'purchase_order' | 'goods_receipt';
}

export const QUARANTINE_REASON = 'RECORD_FAILED';

export interface ErpImportStore {
  startRun(r: { provider: ErpProviderId; since: string; startedAt: string }): Promise<string>;
  /**
   * Atomowy start: tworzy bieg tylko gdy nie trwa inny rozpoczety po `staleBeforeIso` (zwraca null, gdy trwa).
   * Starsze biegi 'running' (porzucone) sa zamykane jako failed/ABANDONED.
   */
  tryStartRun(r: { provider: ErpProviderId; since: string; startedAt: string }, staleBeforeIso: string): Promise<string | null>;
  finishRun(id: string, patch: ErpRunResultPatch): Promise<void>;
  /** Magazyn kluczy provider:kind:externalId dla potoku (dedup). */
  keys(): ImportedKeyStore;
  /** Ujscie zapisu dokumentow dla danego uruchomienia; zapis idempotentny po kluczu zewnetrznym. */
  sink(runId: string, provider: ErpProviderId, importedAt: () => string): ImportSink;
  /** Poczatek ostatniego w pelni udanego uruchomienia danego dostawcy (HWM) albo null. */
  lastSuccessfulStart(provider: ErpProviderId): Promise<string | null>;
  /** Czy trwa uruchomienie rozpoczete po `sinceIso` (ochrona przed rownoleglymi instancjami). */
  hasRunningSince(sinceIso: string): Promise<boolean>;
  recentRuns(limit: number): Promise<ErpRunRecord[]>;
  documentCount(): Promise<number>;
  /**
   * Kwarantanna (ADR-0022 A): zapisuje rekordy, ktore padly w biegu. Zwraca TYLKO nowo (ponownie) odlozone
   * (nowe, albo wczesniej released/resolved); rekord juz quarantined lub rejected nie daje ponownego alertu.
   */
  quarantine(items: QuarantineCandidate[], run: { id: string; provider: ErpProviderId; since: string }, nowIso: string): Promise<QuarantineRecord[]>;
  /** Najwczesniejsze `run_since` rekordow released (ponowna proba cofa okno), albo null. */
  releasedSince(provider: ErpProviderId): Promise<string | null>;
  /** Po udanym biegu: rekordy z dokumentem -> resolved; released bez dokumentu (decyzja przed `decidedBeforeIso`) -> rejected/NOT_RETURNED. */
  settleQuarantine(provider: ErpProviderId, nowIso: string, decidedBeforeIso: string): Promise<{ resolved: number; dropped: number }>;
  listQuarantine(status: QuarantineStatus | undefined, limit: number): Promise<QuarantineRecord[]>;
  /** release = ponowna proba przy nastepnym biegu, reject = oznaczenie. null gdy rekordu brak lub nie jest quarantined. */
  decideQuarantine(key: string, decision: 'release' | 'reject', by: string, nowIso: string): Promise<QuarantineRecord | null>;
  quarantineOpenCount(): Promise<number>;
}

const keyOf = (provider: ErpProviderId, kind: string, id: string): string => `${provider}:${kind}:${id}`;

export class InMemoryErpImportStore implements ErpImportStore {
  readonly runs = new Map<string, ErpRunRecord>();
  readonly claims = new Set<string>();
  readonly documents = new Map<string, { kind: string; payload: unknown; runId: string; importedAt: string }>();
  readonly quarantineRows = new Map<string, QuarantineRecord>();

  async startRun(r: { provider: ErpProviderId; since: string; startedAt: string }): Promise<string> {
    const id = randomUUID();
    this.runs.set(id, { id, status: 'running', ...r, fetched: 0, imported: 0, duplicates: 0, failures: 0, quarantined: 0, retries: 0, errorCode: null, finishedAt: null });
    return id;
  }
  async tryStartRun(r: { provider: ErpProviderId; since: string; startedAt: string }, staleBeforeIso: string): Promise<string | null> {
    // Bez await miedzy sprawdzeniem a wstawieniem: rownolegle starty nie przejda obie (atomowe w event loopie).
    const stale = Date.parse(staleBeforeIso);
    if ([...this.runs.values()].some((x) => x.status === 'running' && Date.parse(x.startedAt) >= stale)) return null;
    for (const [id, run] of this.runs) {
      if (run.status === 'running') this.runs.set(id, { ...run, status: 'failed', errorCode: 'ABANDONED', finishedAt: r.startedAt });
    }
    const id = randomUUID();
    this.runs.set(id, { id, status: 'running', ...r, fetched: 0, imported: 0, duplicates: 0, failures: 0, quarantined: 0, retries: 0, errorCode: null, finishedAt: null });
    return id;
  }
  async finishRun(id: string, p: ErpRunResultPatch): Promise<void> {
    const cur = this.runs.get(id);
    if (!cur) throw new Error(`brak uruchomienia ${id}`);
    const { quarantined, ...rest } = p;
    this.runs.set(id, { ...cur, ...rest, quarantined: quarantined ?? 0 });
  }
  keys(): ImportedKeyStore {
    return {
      has: async (k) => this.documents.has(k),
      add: async (k) => void this.claims.delete(k),
      // Synchroniczne sprawdz-i-ustaw (atomowe w event loopie); claim zdjety dopiero przez release.
      claim: async (k) => {
        if (this.documents.has(k) || this.claims.has(k)) return false;
        this.claims.add(k);
        return true;
      },
      release: async (k) => void this.claims.delete(k),
    };
  }
  sink(runId: string, provider: ErpProviderId, importedAt: () => string): ImportSink {
    return {
      savePurchaseOrder: async (po) => void this.documents.set(keyOf(provider, 'purchase_order', po.poNumber), { kind: 'purchase_order', payload: po, runId, importedAt: importedAt() }),
      saveGoodsReceipt: async (gr) => void this.documents.set(keyOf(provider, 'goods_receipt', gr.grNumber), { kind: 'goods_receipt', payload: gr, runId, importedAt: importedAt() }),
    };
  }
  async lastSuccessfulStart(provider: ErpProviderId): Promise<string | null> {
    const ok = [...this.runs.values()].filter((r) => r.status === 'ok' && r.provider === provider).map((r) => r.startedAt);
    return ok.length ? ok.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)) : null;
  }
  async hasRunningSince(sinceIso: string): Promise<boolean> {
    return [...this.runs.values()].some((r) => r.status === 'running' && Date.parse(r.startedAt) >= Date.parse(sinceIso));
  }
  async recentRuns(limit: number): Promise<ErpRunRecord[]> {
    return [...this.runs.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)).slice(0, limit);
  }
  async documentCount(): Promise<number> {
    return this.documents.size;
  }
  async quarantine(items: QuarantineCandidate[], run: { id: string; provider: ErpProviderId; since: string }, nowIso: string): Promise<QuarantineRecord[]> {
    const out: QuarantineRecord[] = [];
    for (const it of items) {
      const cur = this.quarantineRows.get(it.externalKey);
      if (!cur) {
        const rec: QuarantineRecord = { externalKey: it.externalKey, provider: run.provider, kind: it.kind, status: 'quarantined', reasonCode: QUARANTINE_REASON, attempts: 1, runId: run.id, runSince: run.since, firstSeenAt: nowIso, lastSeenAt: nowIso, decidedBy: null, decidedAt: null };
        this.quarantineRows.set(it.externalKey, rec);
        out.push(rec);
      } else if (cur.status === 'released' || cur.status === 'resolved') {
        const rec: QuarantineRecord = { ...cur, status: 'quarantined', attempts: cur.attempts + 1, runId: run.id, runSince: run.since, lastSeenAt: nowIso, decidedBy: null, decidedAt: null };
        this.quarantineRows.set(it.externalKey, rec);
        out.push(rec);
      }
    }
    return out;
  }
  async releasedSince(provider: ErpProviderId): Promise<string | null> {
    const xs = [...this.quarantineRows.values()].filter((q) => q.status === 'released' && q.provider === provider).map((q) => q.runSince);
    return xs.length ? xs.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : null;
  }
  async settleQuarantine(provider: ErpProviderId, nowIso: string, decidedBeforeIso: string): Promise<{ resolved: number; dropped: number }> {
    let resolved = 0;
    let dropped = 0;
    for (const [k, q] of this.quarantineRows) {
      if (q.provider !== provider) continue;
      if ((q.status === 'quarantined' || q.status === 'released') && this.documents.has(k)) {
        this.quarantineRows.set(k, { ...q, status: 'resolved', lastSeenAt: nowIso });
        resolved++;
      } else if (q.status === 'released' && q.decidedAt !== null && Date.parse(q.decidedAt) <= Date.parse(decidedBeforeIso)) {
        this.quarantineRows.set(k, { ...q, status: 'rejected', reasonCode: 'NOT_RETURNED', lastSeenAt: nowIso });
        dropped++;
      }
    }
    return { resolved, dropped };
  }
  async listQuarantine(status: QuarantineStatus | undefined, limit: number): Promise<QuarantineRecord[]> {
    return [...this.quarantineRows.values()]
      .filter((q) => status === undefined || q.status === status)
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))
      .slice(0, limit);
  }
  async decideQuarantine(key: string, decision: 'release' | 'reject', by: string, nowIso: string): Promise<QuarantineRecord | null> {
    const cur = this.quarantineRows.get(key);
    if (!cur || cur.status !== 'quarantined') return null;
    const rec: QuarantineRecord = { ...cur, status: decision === 'release' ? 'released' : 'rejected', decidedBy: by, decidedAt: nowIso };
    this.quarantineRows.set(key, rec);
    return rec;
  }
  async quarantineOpenCount(): Promise<number> {
    return [...this.quarantineRows.values()].filter((q) => q.status === 'quarantined').length;
  }
}

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

const asRun = (r: Record<string, unknown>): ErpRunRecord => ({
  id: String(r['id']),
  status: r['status'] as ErpRunStatus,
  provider: r['provider'] as ErpProviderId,
  since: iso(r['since']) as string,
  fetched: Number(r['fetched']),
  imported: Number(r['imported']),
  duplicates: Number(r['duplicates']),
  failures: Number(r['failures']),
  quarantined: Number(r['quarantined'] ?? 0),
  retries: Number(r['retries']),
  errorCode: (r['error_code'] as string | null) ?? null,
  startedAt: iso(r['started_at']) as string,
  finishedAt: iso(r['finished_at']),
});

const asQuarantine = (r: Record<string, unknown>): QuarantineRecord => ({
  externalKey: String(r['external_key']),
  provider: r['provider'] as ErpProviderId,
  kind: r['kind'] as QuarantineRecord['kind'],
  status: r['status'] as QuarantineStatus,
  reasonCode: String(r['reason_code']),
  attempts: Number(r['attempts']),
  runId: String(r['run_id']),
  runSince: iso(r['run_since']) as string,
  firstSeenAt: iso(r['first_seen_at']) as string,
  lastSeenAt: iso(r['last_seen_at']) as string,
  decidedBy: r['decided_by'] === null || r['decided_by'] === undefined ? null : String(r['decided_by']),
  decidedAt: iso(r['decided_at']),
});

// Nowy rekord albo ponowne odlozenie po released/resolved; quarantined/rejected zostaja bez zmian (brak wiersza w RETURNING = brak alertu).
const QUARANTINE_SQL = `INSERT INTO erp_import_quarantine (external_key, provider, kind, status, reason_code, attempts, run_id, run_since, first_seen_at, last_seen_at)
  VALUES ($1, $2, $3, 'quarantined', $4, 1, $5, $6, $7, $7)
  ON CONFLICT (external_key) DO UPDATE SET status = 'quarantined', attempts = erp_import_quarantine.attempts + 1, run_id = EXCLUDED.run_id,
    run_since = EXCLUDED.run_since, last_seen_at = EXCLUDED.last_seen_at, decided_by = NULL, decided_at = NULL
  WHERE erp_import_quarantine.status IN ('released', 'resolved')
  RETURNING *`;

const INSERT_DOC = `INSERT INTO erp_import_documents (external_key, provider, kind, payload, run_id, imported_at)
  VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT (external_key) DO NOTHING`;

/** Claim starszy niz to zostaje uznany za porzucony (crash instancji) i moze zostac przejety. */
export const CLAIM_TTL_MS = 15 * 60 * 1000;

// NOT EXISTS: klucz z zapisanym dokumentem nie jest ponownie claimowany (add() usuwa claim, wiec bez tego bylby wyscig z has()).
const CLAIM_SQL = `INSERT INTO erp_import_claims (external_key, claimed_at)
  SELECT $1::text, $2::timestamptz WHERE NOT EXISTS (SELECT 1 FROM erp_import_documents WHERE external_key = $1::text)
  ON CONFLICT (external_key) DO UPDATE SET claimed_at = EXCLUDED.claimed_at WHERE erp_import_claims.claimed_at < $3
  RETURNING external_key`;

/** Implementacja Pg (tabele z migracji 0155 i 0158); testowana na atrapie Queryable, int na serwerze testowym. */
export class PgErpImportStore implements ErpImportStore {
  constructor(private readonly db: Queryable, private readonly nowMs: () => number = Date.now) {}

  async startRun(r: { provider: ErpProviderId; since: string; startedAt: string }): Promise<string> {
    const res = await this.db.query(`INSERT INTO erp_import_runs (provider, since, started_at) VALUES ($1, $2, $3) RETURNING id`, [r.provider, r.since, r.startedAt]);
    return String(res.rows[0]?.['id']);
  }

  async tryStartRun(r: { provider: ErpProviderId; since: string; startedAt: string }, staleBeforeIso: string): Promise<string | null> {
    await this.db.query(`UPDATE erp_import_runs SET status='failed', error_code='ABANDONED', finished_at=$2 WHERE status='running' AND started_at < $1`, [staleBeforeIso, r.startedAt]);
    // Blokada doradcza w jednej instrukcji: dwie instancje nie przejda jednoczesnie przez NOT EXISTS.
    const res = await this.db.query(
      `INSERT INTO erp_import_runs (provider, since, started_at)
       SELECT $1, $2, $3
       WHERE pg_try_advisory_xact_lock(hashtext('erp_import_runs'))
         AND NOT EXISTS (SELECT 1 FROM erp_import_runs WHERE status = 'running' AND started_at >= $4)
       RETURNING id`,
      [r.provider, r.since, r.startedAt, staleBeforeIso],
    );
    return res.rows.length > 0 ? String(res.rows[0]?.['id']) : null;
  }

  async finishRun(id: string, p: ErpRunResultPatch): Promise<void> {
    await this.db.query(
      `UPDATE erp_import_runs SET status=$2, fetched=$3, imported=$4, duplicates=$5, failures=$6, retries=$7, error_code=$8, finished_at=$9, quarantined=$10 WHERE id=$1`,
      [id, p.status, p.fetched, p.imported, p.duplicates, p.failures, p.retries, p.errorCode, p.finishedAt, p.quarantined ?? 0],
    );
  }

  keys(): ImportedKeyStore {
    // Znacznik wlasnego claimu: release usuwa tylko claim tej instancji (po TTL mogl zostac przejety przez inna).
    const mine = new Map<string, string>();
    return {
      has: async (k) => (await this.db.query('SELECT 1 FROM erp_import_documents WHERE external_key = $1 LIMIT 1', [k])).rows.length > 0,
      // Klucz zapisuje sam INSERT dokumentu (ten sam wiersz), wiec osobny zapis nie jest potrzebny.
      // Dokument juz zapisany: claim jest zbedny, usuwamy go (tabela claimow nie rosnie bez konca).
      add: async (k) => {
        const at = mine.get(k);
        mine.delete(k);
        if (at !== undefined) await this.db.query('DELETE FROM erp_import_claims WHERE external_key = $1 AND claimed_at = $2', [k, at]);
      },
      // Atomowy claim: pierwszy INSERT wygrywa, konflikt zwraca 0 wierszy (chyba ze claim porzucony po TTL).
      claim: async (k) => {
        const now = this.nowMs();
        const at = new Date(now).toISOString();
        const r = await this.db.query(CLAIM_SQL, [k, at, new Date(now - CLAIM_TTL_MS).toISOString()]);
        if (r.rows.length === 0) return false;
        mine.set(k, at);
        return true;
      },
      release: async (k) => {
        const at = mine.get(k);
        mine.delete(k);
        if (at !== undefined) await this.db.query('DELETE FROM erp_import_claims WHERE external_key = $1 AND claimed_at = $2', [k, at]);
      },
    };
  }

  sink(runId: string, provider: ErpProviderId, importedAt: () => string): ImportSink {
    const save = async (kind: 'purchase_order' | 'goods_receipt', id: string, doc: PurchaseOrder | GoodsReceipt): Promise<void> => {
      await this.db.query(INSERT_DOC, [keyOf(provider, kind, id), provider, kind, JSON.stringify(doc), runId, importedAt()]);
    };
    return {
      savePurchaseOrder: (po) => save('purchase_order', po.poNumber, po),
      saveGoodsReceipt: (gr) => save('goods_receipt', gr.grNumber, gr),
    };
  }

  async lastSuccessfulStart(provider: ErpProviderId): Promise<string | null> {
    const r = await this.db.query(`SELECT max(started_at) AS hwm FROM erp_import_runs WHERE status = 'ok' AND provider = $1`, [provider]);
    return iso(r.rows[0]?.['hwm']);
  }

  async hasRunningSince(sinceIso: string): Promise<boolean> {
    const r = await this.db.query(`SELECT 1 FROM erp_import_runs WHERE status = 'running' AND started_at >= $1 LIMIT 1`, [sinceIso]);
    return r.rows.length > 0;
  }

  async recentRuns(limit: number): Promise<ErpRunRecord[]> {
    const r = await this.db.query('SELECT * FROM erp_import_runs ORDER BY started_at DESC LIMIT $1', [limit]);
    return r.rows.map(asRun);
  }

  async documentCount(): Promise<number> {
    const r = await this.db.query('SELECT count(*)::int AS n FROM erp_import_documents');
    return Number(r.rows[0]?.['n'] ?? 0);
  }

  async quarantine(items: QuarantineCandidate[], run: { id: string; provider: ErpProviderId; since: string }, nowIso: string): Promise<QuarantineRecord[]> {
    const out: QuarantineRecord[] = [];
    for (const it of items) {
      const r = await this.db.query(QUARANTINE_SQL, [it.externalKey, run.provider, it.kind, QUARANTINE_REASON, run.id, run.since, nowIso]);
      for (const row of r.rows) out.push(asQuarantine(row));
    }
    return out;
  }

  async releasedSince(provider: ErpProviderId): Promise<string | null> {
    const r = await this.db.query(`SELECT min(run_since) AS since FROM erp_import_quarantine WHERE status = 'released' AND provider = $1`, [provider]);
    return iso(r.rows[0]?.['since']);
  }

  async settleQuarantine(provider: ErpProviderId, nowIso: string, decidedBeforeIso: string): Promise<{ resolved: number; dropped: number }> {
    const res = await this.db.query(
      `UPDATE erp_import_quarantine q SET status = 'resolved', last_seen_at = $2
        WHERE q.provider = $1 AND q.status IN ('quarantined', 'released')
          AND EXISTS (SELECT 1 FROM erp_import_documents d WHERE d.external_key = q.external_key)
        RETURNING q.external_key`,
      [provider, nowIso],
    );
    const drop = await this.db.query(
      `UPDATE erp_import_quarantine SET status = 'rejected', reason_code = 'NOT_RETURNED', last_seen_at = $2
        WHERE provider = $1 AND status = 'released' AND decided_at <= $3
        RETURNING external_key`,
      [provider, nowIso, decidedBeforeIso],
    );
    return { resolved: res.rows.length, dropped: drop.rows.length };
  }

  async listQuarantine(status: QuarantineStatus | undefined, limit: number): Promise<QuarantineRecord[]> {
    const r =
      status === undefined
        ? await this.db.query('SELECT * FROM erp_import_quarantine ORDER BY last_seen_at DESC LIMIT $1', [limit])
        : await this.db.query('SELECT * FROM erp_import_quarantine WHERE status = $1 ORDER BY last_seen_at DESC LIMIT $2', [status, limit]);
    return r.rows.map(asQuarantine);
  }

  async decideQuarantine(key: string, decision: 'release' | 'reject', by: string, nowIso: string): Promise<QuarantineRecord | null> {
    const r = await this.db.query(
      `UPDATE erp_import_quarantine SET status = $2, decided_by = $3, decided_at = $4 WHERE external_key = $1 AND status = 'quarantined' RETURNING *`,
      [key, decision === 'release' ? 'released' : 'rejected', by, nowIso],
    );
    return r.rows[0] ? asQuarantine(r.rows[0]) : null;
  }

  async quarantineOpenCount(): Promise<number> {
    const r = await this.db.query(`SELECT count(*)::int AS n FROM erp_import_quarantine WHERE status = 'quarantined'`);
    return Number(r.rows[0]?.['n'] ?? 0);
  }
}
