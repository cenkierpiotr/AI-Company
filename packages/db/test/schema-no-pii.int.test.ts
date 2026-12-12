import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

describe('schemat bez PII w kolumnach tekstowych (information_schema)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('schema-no-pii.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('kolumny text/varchar w public to dokładnie lista dozwolonych', async () => {
    const rows = await t.sql<{ c: string }[]>`
      SELECT c.table_name || '.' || c.column_name AS c
      FROM information_schema.columns c
      JOIN information_schema.tables tb
        ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
      WHERE c.table_schema = 'public'
        AND (c.data_type IN ('text', 'character varying', 'character', 'USER-DEFINED') OR (c.data_type = 'ARRAY' AND c.udt_name IN ('_text', '_varchar')))
        AND c.table_name <> 'schema_migrations'
        AND NOT (c.data_type = 'USER-DEFINED' AND c.udt_name <> 'citext')
      ORDER BY 1`;
    expect(rows.map((r) => r.c)).toEqual([...ALLOWED_TEXT_COLUMNS].sort());
  });
});
