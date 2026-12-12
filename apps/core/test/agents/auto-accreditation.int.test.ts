// Wymaga Postgresa (ACOS_TEST_DATABASE_URL). Uruchamiac z --no-file-parallelism.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { backfillAccreditations, autoAccreditAgent, PgAutoAccreditStore, pgAutoAccreditUnit } from '../../src/agents/auto-accreditation.js';
import { PgAccreditationRepo } from '../../src/agents/accreditation.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let humanId: string;
const skills: Record<string, string> = {};

beforeAll(async () => {
  db = await createTestDb('auto-accred-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const p = await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`);
  const u = await pool.query(`INSERT INTO user_accounts (person_id, login, role) VALUES ($1, 'acc-admin', 'admin') RETURNING id`, [p.rows[0].id]);
  humanId = u.rows[0].id as string;
  for (const [name, status] of [['s-active-1', 'active'], ['s-active-2', 'active'], ['s-retired', 'retired']] as const) {
    const r = await pool.query(`INSERT INTO skills (name, version, manifest, tests_ref, status) VALUES ($1, '1.0.0', '{}', 't', $2) RETURNING id`, [name, status]);
    skills[name] = r.rows[0].id as string;
  }
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

async function seedAgent(label: string, risk: string, status = 'active'): Promise<string> {
  const m = await pool.query(`INSERT INTO agent_manifests (name, version, spec_yaml, hash, skill_version_ids) VALUES ($1, 1, 'x', 'h', $2) RETURNING id`, [label, Object.values(skills)]);
  const person = await pool.query(`INSERT INTO people (kind) VALUES ('agent') RETURNING id`);
  const sys = await pool.query(`INSERT INTO ai_systems (name, purpose, risk_class, provider) VALUES ($1, 'x', 'limited', 'codix') RETURNING id`, [label]);
  const a = await pool.query(
    `INSERT INTO agents (person_id, person_kind, manifest_id, ai_system_id, status, risk_class) VALUES ($1, 'agent', $2, $3, $4, $5) RETURNING id`,
    [person.rows[0].id, m.rows[0].id, sys.rows[0].id, status, risk],
  );
  return a.rows[0].id as string;
}

const mk = () => {
  const audit = new FakeAuditSink();
  return { audit, deps: { enabled: true, audit, clock: new FakeClock(new Date('2026-12-09T10:00:00Z')), unit: pgAutoAccreditUnit(pool) } };
};

describe('auto-akredytacja na Postgresie', () => {
  it('nadaje na aktywne skille (retired pominiety), accredited_by = konto czlowieka, idempotentnie', async () => {
    const id = await seedAgent('a1', 'medium');
    const { deps, audit } = mk();
    const r = await autoAccreditAgent(deps, { agent: { agentId: id }, actorId: humanId });
    expect(r.status).toBe('ok');
    expect(r.granted.sort()).toEqual([skills['s-active-1']!, skills['s-active-2']!].sort());
    const rows = await new PgAccreditationRepo(pool).list(id);
    expect(rows).toHaveLength(2);
    expect(rows.every((x) => x.status === 'active' && x.accreditedBy === humanId)).toBe(true);
    expect(audit.entries).toHaveLength(2);
    expect((await autoAccreditAgent(deps, { agent: { agentId: id }, actorId: humanId })).granted).toEqual([]);
    expect(await new PgAccreditationRepo(pool).list(id)).toHaveLength(2);
  });

  it('critical: nic; nieznane konto: nic i brak wierszy', async () => {
    const crit = await seedAgent('a2', 'critical');
    const { deps } = mk();
    expect((await autoAccreditAgent(deps, { agent: { agentId: crit }, actorId: humanId })).status).toBe('critical_skipped');
    const med = await seedAgent('a3', 'medium');
    expect((await autoAccreditAgent(deps, { agent: { agentId: med }, actorId: '99999999-9999-4999-8999-999999999999' })).status).toBe('no_actor');
    expect(await new PgAccreditationRepo(pool).list(crit)).toHaveLength(0);
    expect(await new PgAccreditationRepo(pool).list(med)).toHaveLength(0);
  });

  it('awaria audytu cofa akredytacje (jedna transakcja)', async () => {
    const id = await seedAgent('a4', 'medium');
    const { deps } = mk();
    const failing = { ...deps, audit: { append: async () => { throw new Error('audit down'); } } };
    await expect(autoAccreditAgent(failing, { agent: { agentId: id }, actorId: humanId })).rejects.toThrow('audit down');
    expect(await new PgAccreditationRepo(pool).list(id)).toHaveLength(0);
  });

  it('backfill: aktywni agenci bez akredytacji dostaja je, critical i nieaktywni nie', async () => {
    await pool.query('TRUNCATE agent_accreditations');
    const ok = await seedAgent('b1', 'low');
    const crit = await seedAgent('b2', 'critical');
    await seedAgent('b3', 'medium', 'inactive');
    const { deps } = mk();
    const full = { ...deps, listAgents: () => new PgAutoAccreditStore(pool).activeAgentIds() };
    const r = await backfillAccreditations(full, { actorId: humanId });
    expect(r.byStatus['critical_skipped']).toBeGreaterThanOrEqual(1);
    expect(await new PgAccreditationRepo(pool).list(ok)).toHaveLength(2);
    expect(await new PgAccreditationRepo(pool).list(crit)).toHaveLength(0);
    expect((await backfillAccreditations(full, { actorId: humanId })).granted).toBe(0);
  });
});
