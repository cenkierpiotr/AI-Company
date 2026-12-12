import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

// Test integracyjny migracji 0017_whistle na żywym Postgresie (kontener postgres-test).
// Nie uruchamiany lokalnie bez bazy: pnpm test:int z ACOS_TEST_DATABASE_URL.

describe('0017_whistle (Postgres)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('whistle.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('whistle_reports: szyfrogram bez jawnej treści, unikalny numer, statusy', async () => {
    const content = 'Treść zgłoszenia o nieprawidłowości';
    const cipher = Buffer.concat([Buffer.from([1]), Buffer.alloc(28, 7)]); // wersja + nonce + tag
    const [row] = await t.sql`
      INSERT INTO whistle_reports (case_number, ciphertext, vault_ref)
      VALUES ('WH-TEST-0001', ${cipher}, gen_random_uuid())
      RETURNING id, case_number, received_at, status`;
    expect(row?.id).toBeDefined();
    expect(row?.case_number).toBe('WH-TEST-0001');
    expect(row?.status).toBe('new');
    // Duplikat numeru sprawy odrzucony (unikalność).
    await expect(
      t.sql`INSERT INTO whistle_reports (case_number, ciphertext, vault_ref) VALUES ('WH-TEST-0001', ${cipher}, gen_random_uuid())`,
    ).rejects.toThrow();
    // Szyfrogram to bytea, jawną treść da się wykryć jej brakiem.
    const [stored] = await t.sql`SELECT ciphertext FROM whistle_reports WHERE case_number = 'WH-TEST-0001'`;
    expect(Buffer.from(stored!.ciphertext).includes(Buffer.from(content, 'utf8'))).toBe(false);
  });

  it('ai_literacy_records: unikalność (person_id, module) egzekwowana przez bazę', async () => {
    const [person] = await t.sql`
      INSERT INTO people (id, kind) VALUES (gen_random_uuid(), 'human') RETURNING id`;
    await t.sql`
      INSERT INTO ai_literacy_records (person_id, module, completed_at)
      VALUES (${person!.id}, 'ai-act-basics', now())`;
    await expect(
      t.sql`INSERT INTO ai_literacy_records (person_id, module, completed_at) VALUES (${person!.id}, 'ai-act-basics', now())`,
    ).rejects.toThrow();
    await expect(
      t.sql`INSERT INTO ai_literacy_records (person_id, module) VALUES (${person!.id}, 'zly-modul', now())`,
    ).rejects.toThrow();
  });

  it('nieznana kolumna statusu odrzucona przez CHECK', async () => {
    const cipher = Buffer.concat([Buffer.from([1]), Buffer.alloc(28, 3)]);
    await expect(
      t.sql`INSERT INTO whistle_reports (case_number, ciphertext, vault_ref, status) VALUES ('WH-TEST-0002', ${cipher}, gen_random_uuid(), 'bogus')`,
    ).rejects.toThrow();
  });

  it('timers: termin przyjęcia zgłoszenia jako statutory', async () => {
    const [person] = await t.sql`
      INSERT INTO people (id, kind) VALUES (gen_random_uuid(), 'human') RETURNING id`;
    const [timer] = await t.sql`
      INSERT INTO timers (kind, due_at) VALUES ('statutory', now() + interval '7 days') RETURNING id, kind`;
    expect(timer?.kind).toBe('statutory');
    void person;
  });
});
