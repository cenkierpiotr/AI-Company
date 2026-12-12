import { createHash } from 'node:crypto';

export type CounterpartyStatus = 'ok' | 'blocked' | 'needs_attention';

export interface CheckResult {
  status: CounterpartyStatus;
  /** Kody powodow (bez danych osobowych i bez numerow rachunkow). */
  reasons: string[];
  mpp: boolean;
  /** Odcisk wejscia (hash rachunku + dzien + progi); zmiana uniewaznia cache. */
  fingerprint: string;
}

export interface CounterpartyRecord {
  nipHash: string;
  countryCode: string;
  name: string | null;
  status: CounterpartyStatus;
  checkedAt: Date;
  result: CheckResult;
}

export interface CounterpartyStore {
  get(nipHash: string): Promise<CounterpartyRecord | null>;
  save(rec: CounterpartyRecord): Promise<void>;
}

export function hashNip(nip: string): string {
  return createHash('sha256').update(nip.replace(/\D/g, '')).digest('hex');
}

export class InMemoryCounterpartyStore implements CounterpartyStore {
  private readonly rows = new Map<string, CounterpartyRecord>();
  async get(nipHash: string): Promise<CounterpartyRecord | null> {
    return this.rows.get(nipHash) ?? null;
  }
  async save(rec: CounterpartyRecord): Promise<void> {
    this.rows.set(rec.nipHash, rec);
  }
}

export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export class PgCounterpartyStore implements CounterpartyStore {
  constructor(private readonly db: Queryable) {}
  async get(nipHash: string): Promise<CounterpartyRecord | null> {
    const r = await this.db.query(
      'SELECT nip_hash, country_code, name, status, checked_at, check_result FROM counterparties WHERE nip_hash = $1',
      [nipHash],
    );
    const row = r.rows[0];
    if (!row || !row['checked_at']) return null;
    return {
      nipHash: String(row['nip_hash']),
      countryCode: String(row['country_code']),
      name: (row['name'] as string | null) ?? null,
      status: row['status'] as CounterpartyStatus,
      checkedAt: new Date(row['checked_at'] as string | Date),
      result: row['check_result'] as CheckResult,
    };
  }
  async save(rec: CounterpartyRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO counterparties (nip_hash, country_code, name, status, checked_at, check_result)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (nip_hash) DO UPDATE SET country_code = EXCLUDED.country_code, name = EXCLUDED.name,
         status = EXCLUDED.status, checked_at = EXCLUDED.checked_at, check_result = EXCLUDED.check_result,
         updated_at = now()`,
      [rec.nipHash, rec.countryCode, rec.name, rec.status, rec.checkedAt, JSON.stringify(rec.result)],
    );
  }
}
