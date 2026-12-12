import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

describe('ograniczenia modelu organizacyjnego (Postgres, M2-T01)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('org-constraints.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  const person = async (kind: string, managerId?: string): Promise<string> => {
    const [r] = await t.sql<{ id: string }[]>`
      INSERT INTO people (kind, manager_id) VALUES (${kind}, ${managerId ?? null}) RETURNING id`;
    return r!.id;
  };

  it('agent jako manager_id człowieka kończy się błędem bazy', async () => {
    const agent = await person('agent');
    await expect(person('human', agent)).rejects.toThrow(/forbid_agent_manager_for_human/);
  });

  it('cykl w hierarchii przełożonych jest odrzucony', async () => {
    const a = await person('human');
    const b = await person('human', a);
    const c = await person('human', b);
    await expect(t.sql`UPDATE people SET manager_id = ${c} WHERE id = ${a}`).rejects.toThrow(
      /forbid_people_manager_cycle/,
    );
  });

  it('cykl w drzewie jednostek jest odrzucony', async () => {
    const [u1] = await t.sql<{ id: string }[]>`INSERT INTO org_units (name, code) VALUES ('A', 'CYC-A') RETURNING id`;
    const [u2] = await t.sql<{ id: string }[]>`
      INSERT INTO org_units (name, code, parent_id) VALUES ('B', 'CYC-B', ${u1!.id}) RETURNING id`;
    await expect(t.sql`UPDATE org_units SET parent_id = ${u2!.id} WHERE id = ${u1!.id}`).rejects.toThrow(
      /forbid_org_unit_cycle/,
    );
  });

  it('przypisanie do stanowiska: to_date nie wcześniej niż from_date', async () => {
    const [u] = await t.sql<{ id: string }[]>`INSERT INTO org_units (name, code) VALUES ('P', 'PA-U') RETURNING id`;
    const [pos] = await t.sql<{ id: string }[]>`
      INSERT INTO positions (org_unit_id, title) VALUES (${u!.id}, 'Stanowisko') RETURNING id`;
    const p = await person('human');
    await t.sql`INSERT INTO position_assignments (person_id, position_id, from_date, to_date)
      VALUES (${p}, ${pos!.id}, '2026-01-01', '2026-06-30')`;
    await expect(
      t.sql`INSERT INTO position_assignments (person_id, position_id, from_date, to_date)
        VALUES (${p}, ${pos!.id}, '2026-06-30', '2026-01-01')`,
    ).rejects.toThrow();
  });

  it('profil agenta-pracownika tylko dla osoby kind=agent', async () => {
    const agent = await person('agent');
    const human = await person('human');
    await t.sql`INSERT INTO agent_worker_profiles (agent_id, accreditation_ref) VALUES (${agent}, 'acc-1')`;
    await expect(t.sql`INSERT INTO agent_worker_profiles (agent_id) VALUES (${human})`).rejects.toThrow();
  });
});
