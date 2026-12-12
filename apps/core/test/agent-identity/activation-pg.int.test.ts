// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgAgentActivation } from '../../src/agent-identity/activation-pg.js';
import { agentUuidFor } from '../../src/agent-identity/seed.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let manifestId: string;

beforeAll(async () => {
  db = await createTestDb('activation-pg-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const m = await pool.query(`INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ('hr-act', 1, 'x', 'h', 1) RETURNING id`);
  manifestId = m.rows[0].id as string;
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

async function seedAgent(draftId: string): Promise<string> {
  const personId = agentUuidFor(`ai-hr:${draftId}`);
  await pool.query(`INSERT INTO people (id, kind) VALUES ($1, 'agent')`, [personId]);
  await pool.query(`INSERT INTO agents (person_id, person_kind, manifest_id) VALUES ($1, 'agent', $2)`, [personId, manifestId]);
  return personId;
}
const row = async (personId: string) => (await pool.query('SELECT status, ai_system_id FROM agents WHERE person_id = $1', [personId])).rows[0] as { status: string; ai_system_id: string | null };

describe('PgAgentActivation (Postgres, trigger 0016)', () => {
  it('agent bez ai_system_id: powstaje wpis rejestru AI, jest podlinkowany i agent jest active', async () => {
    const personId = await seedAgent('draft-a');
    expect(await row(personId)).toMatchObject({ status: 'inactive', ai_system_id: null });
    const act = new PgAgentActivation(pool);
    expect(await act.activate('draft-a')).toBe('activated');
    const r = await row(personId);
    expect(r.status).toBe('active');
    expect(r.ai_system_id).not.toBeNull();
    const sys = await pool.query('SELECT name, risk_class FROM ai_systems WHERE id = $1', [r.ai_system_id]);
    expect(sys.rows[0]).toMatchObject({ name: 'ai-hr:draft-a', risk_class: 'limited' });
    expect(await act.activate('draft-a')).toBe('already_active');
    expect((await pool.query(`SELECT count(*)::int c FROM ai_systems WHERE name = 'ai-hr:draft-a'`)).rows[0]).toMatchObject({ c: 1 });
  });

  it('agent z istniejacym ai_system_id: aktywacja nie tworzy drugiego wpisu', async () => {
    const personId = await seedAgent('draft-b');
    const s = await pool.query(`INSERT INTO ai_systems (name, purpose, risk_class, provider) VALUES ('wlasny', 'x', 'minimal', 'codix') RETURNING id`);
    await pool.query('UPDATE agents SET ai_system_id = $2 WHERE person_id = $1', [personId, s.rows[0].id]);
    const before = (await pool.query('SELECT count(*)::int c FROM ai_systems')).rows[0].c as number;
    expect(await new PgAgentActivation(pool).activate('draft-b')).toBe('activated');
    expect(await row(personId)).toMatchObject({ status: 'active', ai_system_id: s.rows[0].id });
    expect((await pool.query('SELECT count(*)::int c FROM ai_systems')).rows[0].c).toBe(before);
  });

  it('rownolegle aktywacje tego samego agenta: jeden wpis rejestru, brak bledu', async () => {
    const personId = await seedAgent('draft-c');
    const act = new PgAgentActivation(pool);
    await Promise.all([act.activate('draft-c'), act.activate('draft-c'), act.activate('draft-c')]);
    expect((await row(personId)).status).toBe('active');
    expect((await pool.query(`SELECT count(*)::int c FROM ai_systems WHERE name = 'ai-hr:draft-c'`)).rows[0]).toMatchObject({ c: 1 });
  });

  it('brak wiersza agents: blocked_no_agent; trigger bazy nadal blokuje reczny active bez rejestru', async () => {
    expect(await new PgAgentActivation(pool).activate('nie-ma')).toBe('blocked_no_agent');
    const personId = await seedAgent('draft-d');
    await expect(pool.query(`UPDATE agents SET status = 'active' WHERE person_id = $1`, [personId])).rejects.toThrow();
  });
});
