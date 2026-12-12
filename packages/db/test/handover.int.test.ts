import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

// Wymaga Postgresa (CI). Sprawdza ograniczenia migracji 0029 na prawdziwej bazie.
describe('handovers (Postgres)', () => {
  let t: TestDb;
  let a: string;
  let b: string;
  const CASE = 'case:int-1';

  beforeAll(async () => {
    t = await createTestDb('handover', true);
    const rows = await t.sql`INSERT INTO people (kind) VALUES ('human'), ('human') RETURNING id`;
    a = String(rows[0]?.['id']);
    b = String(rows[1]?.['id']);
    await t.sql`INSERT INTO case_owners (case_ref, owner_person_id) VALUES (${CASE}, ${a})`;
  });
  afterAll(async () => {
    await t.drop();
  });

  const ins = (to: string, from = a, status = 'pending') =>
    t.sql`INSERT INTO handovers (case_ref, from_person, to_person, reason_code, requested_by, status, decided_by, decided_at)
          VALUES (${CASE}, ${from}, ${to}, 'leave', ${from}, ${status},
                  ${status === 'pending' ? null : from}, ${status === 'pending' ? null : t.sql`now()`})`;

  it('odrzuca przekazanie samemu sobie', async () => {
    await expect(ins(a)).rejects.toThrow();
  });

  it('dopuszcza jedno oczekujace przekazanie na sprawe', async () => {
    await ins(b);
    await expect(ins(b)).rejects.toThrow();
  });

  it('rozstrzygniete przekazania nie blokuja kolejnych, pending wymaga braku decyzji', async () => {
    await ins(b, a, 'cancelled');
    await expect(
      t.sql`INSERT INTO handovers (case_ref, from_person, to_person, reason_code, requested_by, status)
            VALUES (${CASE}, ${a}, ${b}, 'leave', ${a}, 'accepted')`,
    ).rejects.toThrow();
  });
});
