// I-07: liczniki i mierniki integracji (eksport KSeF, import ERP). Zero PII: etykiety to status i kod bledu.
export type IntegrationCounterName =
  | 'ksef_export_runs_total'
  | 'ksef_export_errors_total'
  | 'erp_import_runs_total'
  | 'erp_import_errors_total';
export type IntegrationGaugeName = 'ksef_export_last_success_timestamp_seconds' | 'erp_import_last_success_timestamp_seconds';
export type IntegrationLabels = Record<string, string>;

/** Wstrzykiwalny odczyt ostatniego udanego biegu (unix ms) po restarcie; null = brak udanego biegu. */
export interface LastSuccessReader {
  ksefLastSuccessMs(): Promise<number | null>;
  erpLastSuccessMs(): Promise<number | null>;
}

interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const toMs = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const ms = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return Number.isFinite(ms) ? ms : null;
};

/** Odczyt z tabel ksef_export_runs i erp_import_runs (migracje 0154, 0155), bez nowych migracji. Tylko status ok. */
export class PgLastSuccessReader implements LastSuccessReader {
  constructor(private readonly db: Queryable) {}

  async ksefLastSuccessMs(): Promise<number | null> {
    const r = await this.db.query("SELECT max(finished_at) AS t FROM ksef_export_runs WHERE status = 'ok'");
    return toMs(r.rows[0]?.['t']);
  }

  async erpLastSuccessMs(): Promise<number | null> {
    const r = await this.db.query("SELECT max(finished_at) AS t FROM erp_import_runs WHERE status = 'ok'");
    return toMs(r.rows[0]?.['t']);
  }
}

const COUNTER_HELP: Record<IntegrationCounterName, string> = {
  ksef_export_runs_total: 'Uruchomienia eksportu KSeF wg wyniku (ok, failed, skipped).',
  ksef_export_errors_total: 'Bledy eksportu KSeF wg kodu (RATE_LIMITED = HTTP 429).',
  erp_import_runs_total: 'Uruchomienia importu ERP wg wyniku (ok, failed).',
  erp_import_errors_total: 'Bledy importu ERP wg powodu.',
};
const GAUGE_HELP: Record<IntegrationGaugeName, string> = {
  ksef_export_last_success_timestamp_seconds: 'Czas ostatniego udanego eksportu KSeF (unix, sekundy).',
  erp_import_last_success_timestamp_seconds: 'Czas ostatniego udanego importu ERP (unix, sekundy).',
};

const keyOf = (labels: IntegrationLabels): string =>
  Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`)
    .join(',');
const esc = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export class IntegrationMetrics {
  private readonly counters = new Map<IntegrationCounterName, Map<string, { labels: IntegrationLabels; value: number }>>();
  private readonly gauges = new Map<IntegrationGaugeName, number>();

  inc(name: IntegrationCounterName, labels: IntegrationLabels = {}, by = 1): void {
    const m = this.counters.get(name) ?? new Map<string, { labels: IntegrationLabels; value: number }>();
    this.counters.set(name, m);
    const k = keyOf(labels);
    const cur = m.get(k);
    if (cur) cur.value += by;
    else m.set(k, { labels: { ...labels }, value: by });
  }

  get(name: IntegrationCounterName, match: IntegrationLabels = {}): number {
    let sum = 0;
    for (const s of this.counters.get(name)?.values() ?? []) {
      if (Object.entries(match).every(([k, v]) => s.labels[k] === v)) sum += s.value;
    }
    return sum;
  }

  setGauge(name: IntegrationGaugeName, value: number): void {
    this.gauges.set(name, value);
  }

  gauge(name: IntegrationGaugeName): number | undefined {
    return this.gauges.get(name);
  }

  /** Wynik eksportu KSeF: ok ustawia znacznik ostatniego sukcesu, blad liczy kod. */
  recordKsefRun(status: 'ok' | 'failed' | 'skipped', nowMs: number, errorCode?: string): void {
    this.inc('ksef_export_runs_total', { status });
    if (status === 'ok') this.setGauge('ksef_export_last_success_timestamp_seconds', Math.floor(nowMs / 1000));
    if (status === 'failed') this.inc('ksef_export_errors_total', { code: errorCode ?? 'EXPORT_FAILED' });
  }

  /** Wynik importu ERP (dla przyszlego konektora ERP; ta sama konwencja co KSeF). */
  recordErpImport(status: 'ok' | 'failed', nowMs: number, reason?: string): void {
    this.inc('erp_import_runs_total', { status });
    if (status === 'ok') this.setGauge('erp_import_last_success_timestamp_seconds', Math.floor(nowMs / 1000));
    if (status === 'failed') this.inc('erp_import_errors_total', { reason: reason ?? 'unknown' });
  }

  /** Start procesu: znaczniki ostatniego sukcesu z bazy (nie cofa nowszej wartosci z pamieci). Blad odczytu nie blokuje startu. */
  async seedLastSuccess(reader: LastSuccessReader): Promise<void> {
    const pairs: [IntegrationGaugeName, () => Promise<number | null>][] = [
      ['ksef_export_last_success_timestamp_seconds', () => reader.ksefLastSuccessMs()],
      ['erp_import_last_success_timestamp_seconds', () => reader.erpLastSuccessMs()],
    ];
    for (const [name, read] of pairs) {
      try {
        const ms = await read();
        if (ms === null) continue;
        const sec = Math.floor(ms / 1000);
        const cur = this.gauges.get(name);
        if (cur === undefined || sec > cur) this.gauges.set(name, sec);
      } catch {
        // brak tabeli/bazy: znacznik zostaje pusty do pierwszego biegu
      }
    }
  }

  render(): string {
    const lines: string[] = [];
    for (const name of Object.keys(COUNTER_HELP) as IntegrationCounterName[]) {
      lines.push(`# HELP ${name} ${COUNTER_HELP[name]}`, `# TYPE ${name} counter`);
      for (const s of this.counters.get(name)?.values() ?? []) {
        const l = Object.keys(s.labels)
          .sort()
          .map((k) => `${k}="${esc(s.labels[k]!)}"`)
          .join(',');
        lines.push(`${name}${l ? `{${l}}` : ''} ${s.value}`);
      }
    }
    for (const name of Object.keys(GAUGE_HELP) as IntegrationGaugeName[]) {
      lines.push(`# HELP ${name} ${GAUGE_HELP[name]}`, `# TYPE ${name} gauge`);
      const v = this.gauges.get(name);
      if (v !== undefined) lines.push(`${name} ${v}`);
    }
    return `${lines.join('\n')}\n`;
  }
}
