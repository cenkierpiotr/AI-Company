import type postgres from 'postgres';

export interface OrgSeed {
  approverId: string;
  adminId: string;
  agentPersonId: string;
}

// Seed testowy (tylko testy): 1 człowiek approver, 1 admin, 1 agent.
export async function seedOrg(sql: postgres.Sql): Promise<OrgSeed> {
  const [unit] = await sql<{ id: string }[]>`INSERT INTO org_units (name, code) VALUES ('Seed', 'SEED') RETURNING id`;
  const person = async (kind: string, managerId?: string): Promise<string> => {
    const [r] = await sql<{ id: string }[]>`
      INSERT INTO people (kind, org_unit_id, manager_id) VALUES (${kind}, ${unit!.id}, ${managerId ?? null}) RETURNING id`;
    return r!.id;
  };
  const adminId = await person('human');
  const approverId = await person('human', adminId);
  const agentPersonId = await person('agent', approverId);
  await sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${adminId}, 'seed-admin', 'admin')`;
  await sql`INSERT INTO user_accounts (person_id, login, role) VALUES (${approverId}, 'seed-approver', 'approver')`;
  const [m] = await sql<{ id: string }[]>`
    INSERT INTO agent_manifests (name, version, spec_yaml, hash) VALUES ('seed', 1, 'name: seed', 'seedhash') RETURNING id`;
  await sql`INSERT INTO agents (person_id, manifest_id, org_unit_id) VALUES (${agentPersonId}, ${m!.id}, ${unit!.id})`;
  return { approverId, adminId, agentPersonId };
}
