// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgControlPlaneState, PgManifestStore } from '../../src/control-plane/stores.js';
import type { AgentManifest } from '../../src/control-plane/types.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;

beforeAll(async () => {
  db = await createTestDb('control-plane-state-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgControlPlaneState (0550): stan przezywa nowa instancje magazynu', () => {
  it('agent, wniosek i odpowiedz idempotentna sa trwale; zmiana statusu i decyzja widoczne', async () => {
    const spec = { api_version: 'v1alpha1', name: 'cp-state-agent', role: 'Demo', max_autonomy: 1, skill_version_ids: [randomUUID()], tools: ['query_domain'] } as AgentManifest;
    const m = await new PgManifestStore(pool).register(spec, 'h-cp');
    const s1 = new PgControlPlaneState(pool);
    const agent = { id: randomUUID(), manifestId: m.id, manifestName: m.name, manifestVersion: m.version, jobTitle: 'Tester', department: null, style: null, status: 'pending_approval' as const, createdBy: 'u1' };
    await s1.addAgent(agent);
    const pr = { id: randomUUID(), kind: 'agent_activation' as const, payload: { agent_id: agent.id }, status: 'pending_approval' as const, requestedBy: { kind: 'human' as const, id: 'u1' }, decidedBy: null };
    await s1.addProposal(pr);
    await s1.idemPut('k1', { requestHash: 'h', status: 201, body: { ok: true } });
    await s1.idemPut('k1', { requestHash: 'inny', status: 500, body: null });
    const s2 = new PgControlPlaneState(pool); // po restarcie
    expect(await s2.getAgent(agent.id)).toEqual(agent);
    expect(await s2.getProposal(pr.id)).toEqual(pr);
    expect(await s2.idemGet('k1')).toEqual({ requestHash: 'h', status: 201, body: { ok: true } });
    await s2.setAgentStatus(agent.id, 'approved');
    await s2.decideProposal(pr.id, 'approved', 'u2');
    expect((await s1.getAgent(agent.id))?.status).toBe('approved');
    expect(await s1.getProposal(pr.id)).toMatchObject({ status: 'approved', decidedBy: 'u2' });
    expect(await s1.getAgent(randomUUID())).toBeUndefined();
  });
});
