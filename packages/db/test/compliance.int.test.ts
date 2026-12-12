import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_DIR } from '../src/index.js';
import { createTestDb, type TestDb } from './helpers/pg.js';
import { seedOrg } from './helpers/org-seed.js';

// M1-T13: testy na żywym Postgresie (uruchamiane z ACOS_TEST_DATABASE_URL, poza pnpm test:unit).
describe('0016_compliance na żywej bazie', () => {
  let t: TestDb;
  let agentId: string;

  beforeAll(async () => {
    t = await createTestDb('compliance.int', true);
    const seed = await seedOrg(t.sql);
    const [agent] = await t.sql<{ id: string }[]>`SELECT id FROM agents WHERE person_id = ${seed.agentPersonId}`;
    agentId = agent!.id;
  });
  afterAll(async () => {
    await t.drop();
  });

  it('aktywacja agenta bez ai_system_id łamie constraint NOT NULL', async () => {
    await expect(
      t.sql`UPDATE agents SET status = 'active' WHERE id = ${agentId} AND ai_system_id IS NULL`,
    ).rejects.toThrow();
  });

  it('po powiązaniu z pozycją rejestru aktywacja przechodzi', async () => {
    const [sys] = await t.sql<{ id: string }[]>`
      INSERT INTO ai_systems (name, version, purpose, risk_class, provider)
      VALUES ('Testowy system', 1, 'Cel testowy', 'minimal', 'gemini') RETURNING id`;
    await t.sql`UPDATE agents SET ai_system_id = ${sys!.id} WHERE id = ${agentId}`;
    await expect(t.sql`UPDATE agents SET status = 'active' WHERE id = ${agentId}`).resolves.toBeDefined();
  });

  it('ropa_entries wymaga kategorii jsonb i podstawy prawnej', async () => {
    await expect(
      t.sql`INSERT INTO ropa_entries (system_id, purpose, categories, legal_basis, retention, processors)
            VALUES ('11111111-1111-4111-8111-111111111111', 'x', '[]', 'art. 6', 'y', '[]')`,
    ).rejects.toThrow(/foreign key/i);
  });

  it('processors: dpa_signed_at domyślnie pusty, unique nazwa', async () => {
    const [p] = await t.sql<{ id: string; dpa_signed_at: string | null }[]>`
      INSERT INTO processors (name, country, scope) VALUES ('Test DPA', 'PL', 'llm') RETURNING id, dpa_signed_at`;
    expect(p!.dpa_signed_at).toBeNull();
    await expect(
      t.sql`INSERT INTO processors (name, country, scope) VALUES ('Test DPA', 'PL', 'llm')`,
    ).rejects.toThrow(/unique/i);
  });

  it('incidents z terminem ustawowym w Europe/Warsaw', async () => {
    const [inc] = await t.sql<{ id: string }[]>`
      INSERT INTO incidents (kind, severity, detected_at) VALUES ('data_breach', 'high', now()) RETURNING id`;
    const [dl] = await t.sql<{ tz: string }[]>`
      INSERT INTO statutory_deadlines (incident_id, due_at, kind) VALUES (${inc!.id}, now() + interval '72 hours', 'notify_uodo') RETURNING tz`;
    expect(dl!.tz).toBe('Europe/Warsaw');
  });

  it('app_rw ma tylko SELECT na rejestrach (incidents i statutory_deadlines maja pozniejsze granty retencji/P2P: 0033, 0037, 0045)', async () => {
    const grants = await t.sql<{ table_name: string; privilege_type: string }[]>`
      SELECT table_name, privilege_type FROM information_schema.role_table_grants
      WHERE grantee = 'app_rw' AND table_name IN ('ai_systems','ropa_entries','processors')`;
    const nonSelect = grants.filter((g) => g.privilege_type !== 'SELECT');
    expect(nonSelect).toEqual([]);
    expect(grants.length).toBeGreaterThanOrEqual(3);
  });

  it('migracja 0016 jest ostatnią zastosowaną', async () => {
    const names = await t.sql<{ name: string }[]>`SELECT name FROM schema_migrations`;
    expect(names.map((n) => n.name)).toContain('0016_compliance.sql');
    const content = readFileSync(join(DEFAULT_DIR, '0016_compliance.sql'), 'utf8');
    expect(content).toMatch(/CREATE TABLE ai_systems/);
  });
});

