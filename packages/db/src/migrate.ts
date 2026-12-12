import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type postgres from 'postgres';

const LOCK_ID = 7001;
const NAME_RE = /^\d{4}_.+\.sql$/;

export const DEFAULT_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

export function checksum(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

export function listMigrationFiles(dir: string = DEFAULT_DIR): string[] {
  return readdirSync(dir).filter((f) => NAME_RE.test(f)).sort();
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

// Migracje tylko "do przodu": każda w transakcji, pod advisory lock, z kontrolą checksumu.
export async function migrate(sql: postgres.Sql, dir: string = DEFAULT_DIR): Promise<MigrateResult> {
  const conn = await sql.reserve();
  const result: MigrateResult = { applied: [], skipped: [] };
  try {
    await conn`SELECT pg_advisory_lock(${LOCK_ID})`;
    try {
      await conn.unsafe(
        `CREATE TABLE IF NOT EXISTS schema_migrations (
           name text PRIMARY KEY,
           checksum text NOT NULL,
           applied_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      const done = new Map<string, string>(
        (await conn<{ name: string; checksum: string }[]>`SELECT name, checksum FROM schema_migrations`).map(
          (r) => [r.name, r.checksum],
        ),
      );
      for (const name of listMigrationFiles(dir)) {
        const content = readFileSync(join(dir, name), 'utf8');
        const sum = checksum(content);
        const prev = done.get(name);
        if (prev !== undefined) {
          if (prev !== sum) throw new Error(`Checksum migracji ${name} zmieniony po zastosowaniu`);
          result.skipped.push(name);
          continue;
        }
        await conn.unsafe('BEGIN');
        try {
          await conn.unsafe(content);
          await conn`INSERT INTO schema_migrations (name, checksum) VALUES (${name}, ${sum})`;
          await conn.unsafe('COMMIT');
        } catch (e) {
          await conn.unsafe('ROLLBACK');
          throw e;
        }
        result.applied.push(name);
      }
    } finally {
      await conn`SELECT pg_advisory_unlock(${LOCK_ID})`;
    }
  } finally {
    conn.release();
  }
  return result;
}
