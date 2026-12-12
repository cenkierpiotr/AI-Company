import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/migrate.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

describe('migrate (Postgres)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('migrate.int');
  });
  afterAll(async () => {
    await t.drop();
  });

  it('migracja na pustej bazie instaluje vector i role', async () => {
    const r = await migrate(t.sql);
    expect(r.applied).toContain('0000_init.sql');
    const ext = await t.sql`SELECT extname FROM pg_extension`;
    const names = ext.map((e) => e.extname);
    expect(names).toContain('vector');
    expect(names).toContain('pgcrypto');
    const roles = await t.sql`SELECT rolname FROM pg_roles WHERE rolname IN ('app_rw','audit_writer')`;
    expect(roles).toHaveLength(2);
  });

  it('drugie uruchomienie nic nie zmienia', async () => {
    const r = await migrate(t.sql);
    expect(r.applied).toEqual([]);
    expect(r.skipped).toContain('0000_init.sql');
  });

  it('zmiana checksumu zastosowanego pliku kończy się błędem', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mig-'));
    writeFileSync(join(dir, '0000_init.sql'), 'SELECT 1;');
    await expect(migrate(t.sql, dir)).rejects.toThrow(/Checksum/);
  });
});
