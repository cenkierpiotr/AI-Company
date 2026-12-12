import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

// Wymaga Postgresa (CI). Ograniczenia migracji 0060/0061 na prawdziwej bazie.
describe('agent_identities i profile (Postgres)', () => {
  let t: TestDb;
  let identityId: string;

  const insVersion = (version: number, active: boolean) =>
    t.sql`INSERT INTO agent_profile_versions (identity_id, version, is_active, job_title)
          VALUES (${identityId}, ${version}, ${active}, 'Analityk')`;

  beforeAll(async () => {
    t = await createTestDb('agent-identity', true);
    const [p] = await t.sql`INSERT INTO people (kind) VALUES ('agent') RETURNING id`;
    await t.sql`INSERT INTO agent_worker_profiles (agent_id) VALUES (${String(p!['id'])})`;
    const subj = String(p!['id']);
    await t.sql`INSERT INTO data_subjects (id) VALUES (${subj})`;
    const keyId = '00000000-0000-4000-8000-000000000a01';
    await t.sql`INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key) VALUES (${subj}, ${keyId}, 'kek-test', decode('00', 'hex'))`;
    const refs: string[] = [];
    for (const f of ['first_name', 'last_name', 'email']) {
      const [r] = await t.sql`INSERT INTO pii_vault (subject_id, key_id, field, ciphertext) VALUES (${subj}, ${keyId}, ${f}, decode('00', 'hex')) RETURNING id`;
      refs.push(String(r!['id']));
    }
    const [i] = await t.sql`INSERT INTO agent_identities (agent_id, subject_id, first_name_ref, last_name_ref, email_ref)
      VALUES (${String(p!['id'])}, ${subj}, ${refs[0]!}, ${refs[1]!}, ${refs[2]!}) RETURNING id`;
    identityId = String(i!['id']);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('wersje musza byc kolejne bez luk', async () => {
    await expect(insVersion(2, true)).rejects.toThrow();
    await insVersion(1, true);
  });

  it('dopuszcza dokladnie jedna aktywna wersje', async () => {
    await expect(insVersion(2, true)).rejects.toThrow();
    await t.sql`UPDATE agent_profile_versions SET is_active = false WHERE identity_id = ${identityId}`;
    await insVersion(2, true);
  });

  it('wersje sa niezmienne poza is_active i nie da sie ich usunac', async () => {
    await expect(t.sql`UPDATE agent_profile_versions SET job_title = 'X' WHERE identity_id = ${identityId}`).rejects.toThrow();
    await expect(t.sql`UPDATE agent_profile_versions SET is_active = true WHERE identity_id = ${identityId} AND version = 1`).rejects.toThrow();
  });

  it('styl: ton spoza listy i formalnosc poza zakresem sa odrzucane', async () => {
    const [v] = await t.sql`SELECT id FROM agent_profile_versions WHERE identity_id = ${identityId} AND version = 2`;
    const ins = (tone: string, formality: number) =>
      t.sql`INSERT INTO agent_profile_style (version_id, role_code, tone, traits, phrases, formality, avg_sentence_words)
            VALUES (${String(v!['id'])}, 'analyst', ${tone}, ${t.sql.json(['a', 'b'])}, ${t.sql.json(['x'])}, ${formality}, 12)`;
    await expect(ins('sarkastyczny', 0.5)).rejects.toThrow();
    await expect(ins('formal', 1.5)).rejects.toThrow();
    await ins('formal', 0.5);
  });
});
