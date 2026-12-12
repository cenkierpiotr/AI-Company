// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { InMemorySecretStore, SubjectKeys } from '@acos/crypto';
import { AgentIdentityRepo, PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, createClient } from '@acos/db';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedIdentities, type IdentitySeedPort } from '../../src/agent-identity/seed.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let sql: ReturnType<typeof createClient>;
let vault: PiiVaultRepo;
let port: IdentitySeedPort;

beforeAll(async () => {
  db = await createTestDb('identities-seed', true);
  sql = createClient(db.url);
  const secrets = new InMemorySecretStore();
  await secrets.set('kek-1', randomBytes(32));
  const logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
  vault = new PiiVaultRepo(sql, new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => new Date(0) }));
  const repo = new AgentIdentityRepo(sql, vault);
  // Adapter identyczny jak w seed-cli.ts.
  port = {
    async find(agentUuid) {
      const [r] = await sql<{ id: string; has_profile: boolean }[]>`
        SELECT i.id, EXISTS (SELECT 1 FROM agent_profile_versions v WHERE v.identity_id = i.id) AS has_profile
        FROM agent_identities i WHERE i.agent_id = ${agentUuid}`;
      return r ? { id: r.id, hasProfile: r.has_profile } : undefined;
    },
    async ensureAgent(agentUuid) {
      await sql`INSERT INTO people (id, kind) VALUES (${agentUuid}, 'agent') ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO agent_worker_profiles (agent_id) VALUES (${agentUuid}) ON CONFLICT DO NOTHING`;
    },
    create: (input) => repo.create(input),
    addProfileVersion: (id, p) => repo.addProfileVersion(id, p, 'identities-seed'),
  };
});
afterAll(async () => {
  await sql.end();
  await db.drop();
});

describe('identities:seed (Postgres)', () => {
  it('tworzy tozsamosci z zaszyfrowanym PII i aktywnym profilem, drugi przebieg jest no-op', async () => {
    const rep = await seedIdentities(port, 60);
    expect(rep.created).toBe(60);
    const [c] = await sql`SELECT count(*)::int AS n FROM agent_identities`;
    expect(c!['n']).toBe(60);
    const [p] = await sql`SELECT count(*)::int AS n FROM agent_profile_versions WHERE is_active`;
    expect(p!['n']).toBe(60);
    const [row] = await sql`SELECT first_name_ref, email_ref FROM agent_identities ORDER BY created_at, id LIMIT 1`;
    expect(await vault.read(String(row!['email_ref']))).toMatch(/@lumera\.example$/);
    expect(await vault.read(String(row!['first_name_ref']))).toMatch(/\S+/);
    const again = await seedIdentities(port, 60);
    expect(again.created).toBe(0);
    expect(again.skipped).toBe(60);
    expect(again.genders).toEqual(rep.genders);
    expect(Object.keys(rep.genders)).toHaveLength(60);
  });
});
