// M3-T12: pomiar bazowy czasu czlowieka (reczne przetwarzanie faktury), bez danych osobowych.
// invoice_ref to kod pozycji, person to pseudonim (kod). Import z CSV jest idempotentny.

export const BASELINE_MIN_SAMPLES = 30;

export interface BaselineStep {
  name: string;
  seconds: number;
}

export interface BaselineRecord {
  invoiceRef: string;
  startedAt: Date;
  finishedAt: Date;
  person: string;
  steps: BaselineStep[];
  durationSeconds: number;
}

export interface BaselineStore {
  /** true gdy dodano, false gdy duplikat (invoice_ref + person + started_at). */
  add(rec: BaselineRecord): Promise<boolean>;
  list(): Promise<BaselineRecord[]>;
}

export class InMemoryBaselineStore implements BaselineStore {
  private readonly rows = new Map<string, BaselineRecord>();
  async add(rec: BaselineRecord): Promise<boolean> {
    const key = `${rec.invoiceRef}|${rec.person}|${rec.startedAt.toISOString()}`;
    if (this.rows.has(key)) return false;
    this.rows.set(key, rec);
    return true;
  }
  async list(): Promise<BaselineRecord[]> {
    return [...this.rows.values()];
  }
}

export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export class PgBaselineStore implements BaselineStore {
  constructor(private readonly db: Queryable) {}
  async add(rec: BaselineRecord): Promise<boolean> {
    const r = await this.db.query(
      `INSERT INTO manual_baseline (invoice_ref, started_at, finished_at, person, steps)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (invoice_ref, person, started_at) DO NOTHING
       RETURNING id`,
      [rec.invoiceRef, rec.startedAt, rec.finishedAt, rec.person, JSON.stringify(rec.steps)],
    );
    return r.rows.length > 0;
  }
  async list(): Promise<BaselineRecord[]> {
    const r = await this.db.query(
      'SELECT invoice_ref, started_at, finished_at, person, steps FROM manual_baseline ORDER BY started_at',
    );
    return r.rows.map((x) => {
      const startedAt = new Date(x['started_at'] as string | Date);
      const finishedAt = new Date(x['finished_at'] as string | Date);
      return {
        invoiceRef: x['invoice_ref'] as string,
        startedAt,
        finishedAt,
        person: x['person'] as string,
        steps: x['steps'] as BaselineStep[],
        durationSeconds: (finishedAt.getTime() - startedAt.getTime()) / 1000,
      };
    });
  }
}

export interface BaselineImportError {
  line: number;
  field: string;
  code: string;
}

export interface BaselineImportResult {
  total: number;
  imported: number;
  duplicate: number;
  /** Bledy bez wartosci komorek (moga zawierac dane osobowe). */
  errors: BaselineImportError[];
}

const HEADER = ['invoice_ref', 'started_at', 'finished_at', 'person', 'steps'];
const REF_RE = /^[A-Za-z0-9_./-]{1,64}$/;
const PERSON_RE = /^[A-Za-z0-9_-]{1,16}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function parseDate(v: string): Date | null {
  if (!ISO_RE.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseSteps(v: string): BaselineStep[] | null {
  if (v === '') return [];
  const out: BaselineStep[] = [];
  for (const part of v.split(';')) {
    const m = /^([A-Za-z0-9_-]{1,40}):(\d{1,6})$/.exec(part.trim());
    if (!m) return null;
    out.push({ name: m[1] as string, seconds: Number(m[2]) });
  }
  return out;
}

export async function importBaselineCsv(csv: string, store: BaselineStore): Promise<BaselineImportResult> {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  const head = (lines[0] ?? '').split(',').map((h) => h.trim());
  if (head.length !== HEADER.length || head.some((h, i) => h !== HEADER[i])) {
    throw new Error(`Zly naglowek CSV, oczekiwano: ${HEADER.join(',')}`);
  }
  const res: BaselineImportResult = { total: 0, imported: 0, duplicate: 0, errors: [] };
  for (let i = 1; i < lines.length; i++) {
    res.total++;
    const line = i + 1;
    const cells = (lines[i] as string).split(',').map((c) => c.trim());
    const [ref = '', s = '', f = '', person = '', steps = ''] = cells;
    const errs: BaselineImportError[] = [];
    if (cells.length > HEADER.length) errs.push({ line, field: '(row)', code: 'TOO_MANY_COLUMNS' });
    if (!REF_RE.test(ref)) errs.push({ line, field: 'invoice_ref', code: 'INVALID' });
    if (!PERSON_RE.test(person)) errs.push({ line, field: 'person', code: 'INVALID' });
    const sd = parseDate(s);
    const fd = parseDate(f);
    if (!sd) errs.push({ line, field: 'started_at', code: 'INVALID_DATE' });
    if (!fd) errs.push({ line, field: 'finished_at', code: 'INVALID_DATE' });
    else if (sd && fd.getTime() <= sd.getTime()) errs.push({ line, field: 'finished_at', code: 'NOT_AFTER_START' });
    const st = parseSteps(steps);
    if (!st) errs.push({ line, field: 'steps', code: 'INVALID' });
    if (errs.length > 0 || !sd || !fd || !st) {
      res.errors.push(...errs);
      continue;
    }
    const added = await store.add({
      invoiceRef: ref,
      startedAt: sd,
      finishedAt: fd,
      person,
      steps: st,
      durationSeconds: (fd.getTime() - sd.getTime()) / 1000,
    });
    if (added) res.imported++;
    else res.duplicate++;
  }
  return res;
}

export interface BaselineSummary {
  count: number;
  meetsMinimum: boolean;
  medianSeconds: number | null;
  meanSeconds: number | null;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

export function summarizeBaseline(rows: BaselineRecord[]): BaselineSummary {
  const d = rows.map((r) => r.durationSeconds);
  return {
    count: rows.length,
    meetsMinimum: rows.length >= BASELINE_MIN_SAMPLES,
    medianSeconds: median(d),
    meanSeconds: d.length === 0 ? null : d.reduce((a, b) => a + b, 0) / d.length,
  };
}
