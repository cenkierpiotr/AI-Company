import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedOrg } from './helpers/org-seed.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

const uuid = '00000000-0000-0000-0000-0000000000';

describe('model organizacyjny (Postgres)', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb('org-schema.int', true);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('migracja nie wstawia danych; seed testowy: approver, admin, agent', async () => {
    const [r0] = await t.sql`SELECT count(*)::int AS n FROM people`;
    expect(r0?.n).toBe(0);
    const s = await seedOrg(t.sql);
    const roles = await t.sql`SELECT role FROM user_accounts ORDER BY role`;
    expect(roles.map((r) => r.role)).toEqual(['admin', 'approver']);
    const [ag] = await t.sql`SELECT count(*)::int AS n FROM agents WHERE person_id = ${s.agentPersonId}`;
    expect(ag?.n).toBe(1);
  });

  it('osoba będąca przełożonym człowieka nie może zostać agentem', async () => {
    const [boss] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    await t.sql`INSERT INTO people (kind, manager_id) VALUES ('human', ${boss!.id})`;
    await expect(t.sql`UPDATE people SET kind = 'agent' WHERE id = ${boss!.id}`).rejects.toThrow();
  });

  it('agent jako manager_id człowieka kończy się błędem bazy', async () => {
    const [agent] = await t.sql`INSERT INTO people (kind) VALUES ('agent') RETURNING id`;
    await expect(
      t.sql`INSERT INTO people (kind, manager_id) VALUES ('human', ${agent!.id})`,
    ).rejects.toThrow(/forbid_agent_manager_for_human|przełożon/i);
  });

  it('UPDATE człowieka na managera-agenta też jest odrzucony', async () => {
    const [agent] = await t.sql`INSERT INTO people (kind) VALUES ('agent') RETURNING id`;
    const [h] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    await expect(t.sql`UPDATE people SET manager_id = ${agent!.id} WHERE id = ${h!.id}`).rejects.toThrow();
  });

  it('człowiek pod człowiekiem oraz agent pod agentem lub człowiekiem są dozwolone', async () => {
    const [boss] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    await t.sql`INSERT INTO people (kind, manager_id) VALUES ('human', ${boss!.id})`;
    await t.sql`INSERT INTO people (kind, manager_id) VALUES ('agent', ${boss!.id})`;
  });

  it('user_accounts może wskazywać tylko kind=human', async () => {
    const [agent] = await t.sql`INSERT INTO people (kind) VALUES ('agent') RETURNING id`;
    const [h] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    await t.sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${h!.id}, 'ok', 'viewer')`;
    await expect(
      t.sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${agent!.id}, 'zly', 'viewer')`,
    ).rejects.toThrow();
  });

  it('user_accounts: rola spoza listy i duplikat loginu odrzucone', async () => {
    const [h] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    await expect(
      t.sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${h!.id}, 'r1', 'root')`,
    ).rejects.toThrow();
    await expect(
      t.sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${h!.id}, 'ok', 'admin')`,
    ).rejects.toThrow();
  });

  it('agents wymaga person kind=agent; manifesty unikalne po (name, version)', async () => {
    const [h] = await t.sql`INSERT INTO people (kind) VALUES ('human') RETURNING id`;
    const [m] = await t.sql`
      INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy)
      VALUES ('finance', 1, 'name: finance', 'h1', 1) RETURNING id`;
    await expect(
      t.sql`INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy)
            VALUES ('finance', 1, 'x', 'h2', 1)`,
    ).rejects.toThrow();
    await expect(
      t.sql`INSERT INTO agents (person_id, manifest_id) VALUES (${h!.id}, ${m!.id})`,
    ).rejects.toThrow();
    const [a] = await t.sql`INSERT INTO people (kind) VALUES ('agent') RETURNING id`;
    await t.sql`INSERT INTO agents (person_id, manifest_id) VALUES (${a!.id}, ${m!.id})`;
  });

  it('display_name_ref wymaga istniejacego wpisu w pii_vault (FK z M0-T08)', async () => {
    await expect(t.sql`INSERT INTO people (kind, display_name_ref) VALUES ('human', ${uuid + '99'})`).rejects.toThrow(/foreign key/i);
  });

  it('org_units: hierarchia i positions wskazują jednostkę', async () => {
    const [u] = await t.sql`INSERT INTO org_units (name, code) VALUES ('Finanse', 'FIN') RETURNING id`;
    await t.sql`INSERT INTO org_units (name, code, parent_id) VALUES ('Księgowość', 'FIN-K', ${u!.id})`;
    const [p] = await t.sql`INSERT INTO positions (org_unit_id, title) VALUES (${u!.id}, 'CFO') RETURNING id`;
    await t.sql`INSERT INTO people (kind, org_unit_id, position_id) VALUES ('human', ${u!.id}, ${p!.id})`;
    await expect(t.sql`INSERT INTO org_units (name, code) VALUES ('Dup', 'FIN')`).rejects.toThrow();
  });
});
