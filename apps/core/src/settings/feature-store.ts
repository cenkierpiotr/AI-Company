import type { Queryable } from '../safety/counter-store.js';
import type { FeatureKey } from './features.js';

export interface FeatureRow {
  key: FeatureKey;
  enabled: boolean;
  config: Record<string, unknown>;
  updatedBy: string | null;
  updatedAt: Date | null;
}

export interface FeatureSettingsStore {
  get(key: FeatureKey): Promise<FeatureRow | null>;
  list(): Promise<FeatureRow[]>;
  /** Zapis (upsert); afterWrite dostaje klienta transakcji (Pg) albo undefined (pamiec), by audyt dolaczyl do tej samej transakcji. */
  save(row: { key: FeatureKey; enabled: boolean; config: Record<string, unknown>; updatedBy: string; at: Date }, afterWrite?: (tx: unknown) => Promise<void>): Promise<void>;
}

export class InMemoryFeatureStore implements FeatureSettingsStore {
  private readonly rows = new Map<FeatureKey, FeatureRow>();
  async get(key: FeatureKey): Promise<FeatureRow | null> {
    return this.rows.get(key) ?? null;
  }
  async list(): Promise<FeatureRow[]> {
    return [...this.rows.values()];
  }
  async save(row: { key: FeatureKey; enabled: boolean; config: Record<string, unknown>; updatedBy: string; at: Date }, afterWrite?: (tx: unknown) => Promise<void>): Promise<void> {
    if (afterWrite) await afterWrite(undefined);
    this.rows.set(row.key, { key: row.key, enabled: row.enabled, config: row.config, updatedBy: row.updatedBy, updatedAt: row.at });
  }
}

interface PoolLike extends Queryable {
  connect(): Promise<Queryable & { release(): void }>;
}

function mapRow(r: Record<string, unknown>): FeatureRow {
  return {
    key: String(r['key']) as FeatureKey,
    enabled: r['enabled'] === true,
    config: (r['config'] as Record<string, unknown> | null) ?? {},
    updatedBy: r['updated_by'] === null || r['updated_by'] === undefined ? null : String(r['updated_by']),
    updatedAt: r['updated_at'] instanceof Date ? r['updated_at'] : null,
  };
}

export class PgFeatureStore implements FeatureSettingsStore {
  constructor(private readonly pool: PoolLike) {}

  async get(key: FeatureKey): Promise<FeatureRow | null> {
    const { rows } = await this.pool.query('SELECT key, enabled, config, updated_by, updated_at FROM feature_settings WHERE key = $1', [key]);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async list(): Promise<FeatureRow[]> {
    const { rows } = await this.pool.query('SELECT key, enabled, config, updated_by, updated_at FROM feature_settings ORDER BY key');
    return rows.map(mapRow);
  }

  async save(row: { key: FeatureKey; enabled: boolean; config: Record<string, unknown>; updatedBy: string; at: Date }, afterWrite?: (tx: unknown) => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO feature_settings (key, enabled, config, updated_by, updated_at) VALUES ($1, $2, $3::jsonb, (SELECT id FROM user_accounts WHERE id = $4::uuid), $5)
         ON CONFLICT (key) DO UPDATE SET enabled = EXCLUDED.enabled, config = EXCLUDED.config, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [row.key, row.enabled, JSON.stringify(row.config), row.updatedBy, row.at],
      );
      if (afterWrite) await afterWrite(client);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
