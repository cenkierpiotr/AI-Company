import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { migrate } from '../../src/migrate.js';

// Adres kontenera Compose `postgres-test` (obraz pgvector/pgvector:pg16), np.
// postgres://postgres:postgres@127.0.0.1:55432/postgres
export function adminUrl(): string {
  const url = process.env.ACOS_TEST_DATABASE_URL;
  if (!url) throw new Error('Brak ACOS_TEST_DATABASE_URL (kontener postgres-test)');
  return url;
}

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

export interface TestDb {
  sql: postgres.Sql;
  url: string;
  drop(): Promise<void>;
}

// Osobna baza per plik testowy; `template` opcjonalnie z już zmigrowanego szablonu.
export async function createTestDb(name: string, migrateIt = false): Promise<TestDb> {
  const admin = postgres(adminUrl(), { max: 1, onnotice: () => {} });
  const db = `t_${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
  await admin.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${db}`);
  await admin.end();
  const url = withDb(adminUrl(), db);
  const sql = postgres(url, { max: 4, onnotice: () => {} });
  if (migrateIt) await migrate(sql);
  return {
    sql,
    url,
    async drop() {
      await sql.end();
      const a = postgres(adminUrl(), { max: 1, onnotice: () => {} });
      await a.unsafe(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      await a.end();
    },
  };
}
