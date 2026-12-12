import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureSubject, subjectIdFor } from '../src/repos/subject-registry.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

describe('rejestr podmiotów (Postgres)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('subject-registry.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('ensureSubject jest idempotentny i zapisuje wiersz w data_subjects', async () => {
    const local = randomUUID();
    const a = await ensureSubject(t.sql, 'people', local);
    const b = await ensureSubject(t.sql, 'people', local);
    expect(a).toBe(b);
    expect(a).toBe(subjectIdFor('people', local));
    const [r] = await t.sql`SELECT count(*)::int AS n FROM data_subjects WHERE id = ${a}`;
    expect(r?.n).toBe(1);
  });
});
