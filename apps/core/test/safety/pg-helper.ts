import { migrate } from '@acos/db';
import { createHash } from 'node:crypto';
import pg from 'pg';
import postgres from 'postgres';

export interface TestDb {
  url: string;
  drop(): Promise<void>;
}

function withDb(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

// Osobna, zmigrowana baza per plik testowy (ACOS_TEST_DATABASE_URL = kontener postgres-test).
export async function createTestDb(name: string, migrateIt = false): Promise<TestDb> {
  const adminUrl = process.env['ACOS_TEST_DATABASE_URL'];
  if (!adminUrl) throw new Error('Brak ACOS_TEST_DATABASE_URL (kontener postgres-test)');
  const db = `t_${createHash('sha256').update(name).digest('hex').slice(0, 16)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  admin.on('error', () => {});
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${db}`);
  } finally {
    await admin.end().catch(() => undefined);
  }
  const url = withDb(adminUrl, db);
  if (migrateIt) {
    const sql = postgres(url, { max: 2, onnotice: () => {} });
    try {
      await migrate(sql);
    } finally {
      await sql.end();
    }
  }
  return {
    url,
    async drop() {
      const a = new pg.Client({ connectionString: adminUrl });
      a.on('error', () => {});
      await a.connect();
      try {
      // poczekaj aż zamykane właśnie pule/klienty zwolnią sesje, dopiero potem FORCE (unika 57P01 u świeżo zamykanych klientów)
      for (let i = 0; i < 40; i++) {
        const { rows } = await a.query('SELECT count(*)::int c FROM pg_stat_activity WHERE datname = $1', [db]);
        if (rows[0].c === 0) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await a.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
      } finally {
        await a.end().catch(() => undefined);
      }
    },
  };
}
