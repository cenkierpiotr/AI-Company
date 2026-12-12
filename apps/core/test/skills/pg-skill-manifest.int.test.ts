// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). NIEZWERYFIKOWANE: brak Dockera przy pisaniu (M2-H1).
import { parseSkillManifest } from '@acos/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgSkillRegistryStore, type SkillRecord, type SkillVersionRecord } from '../../src/skills/registry.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgSkillRegistryStore;
const ID = 'b0000000-0000-4000-8000-000000000001';

const manifest = parseSkillManifest({
  api_version: 'v1alpha1', name: 'invoice-triage', version: '1.0.0', max_autonomy: 2,
  role: 'Klasyfikacja faktur', max_taint: 'internal', risk_class: 'medium',
  legal_basis: 'art. 6 ust. 1 lit. b RODO', owner: 'jan.kowalski',
  tools: ['query_domain'], mcp_resources: ['acos://policy/faktury'], mcp_prompts: ['ocena-cv'],
});
const rec: SkillRecord = { id: ID, name: 'invoice-triage', version: '1.0.0', maxAutonomy: 2, testsRef: 'ci', status: 'draft' };
const ver: SkillVersionRecord = {
  skillId: ID, semver: '1.0.0', hash: 'h', legalBasis: 'x', reviewBy: new Date('2027-01-01T00:00:00Z'),
  owner: 'jan.kowalski', maxTaint: 'internal', riskClass: 'medium', ciStatus: 'green',
};

beforeAll(async () => {
  db = await createTestDb('m2-h1-skill-manifest', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgSkillRegistryStore(pool);
  await store.insertSkill(rec, ver, manifest, null);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgSkillRegistryStore.skillManifest (Postgres)', () => {
  it('zwraca sparsowany manifest zainstalowanej wersji (tools/mcp_resources/mcp_prompts)', async () => {
    const m = await store.skillManifest(ID, '1.0.0');
    expect(m?.tools).toEqual(['query_domain']);
    expect(m?.mcp_resources).toEqual(['acos://policy/faktury']);
    expect(m?.mcp_prompts).toEqual(['ocena-cv']);
  });
  it('nieznany skill albo inna wersja niz biezaca = null', async () => {
    expect(await store.skillManifest('b0000000-0000-4000-8000-0000000000ff', '1.0.0')).toBeNull();
    expect(await store.skillManifest(ID, '9.9.9')).toBeNull();
  });
  it('uszkodzony manifest w bazie = null (fail closed, brak dostepu)', async () => {
    await pool.query(`UPDATE skills SET manifest = '{"name": 5}'::jsonb WHERE id = $1`, [ID]);
    expect(await store.skillManifest(ID, '1.0.0')).toBeNull();
  });
});
