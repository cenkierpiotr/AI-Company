// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { InMemorySecretStore, SubjectKeys } from '@acos/crypto';
import { AgentIdentityRepo, PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, createClient } from '@acos/db';
import { FakeClock } from '@acos/testing';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentHirePort, createPgIdentityPort } from '../../src/agent-identity/hire-adapter.js';
import { AiHrError, AiHrService, HIRE_INTENT, intentIdFor } from '../../src/ai-hr/service.js';
import { PgRoleDraftStore } from '../../src/ai-hr/store.js';
import { PgInboxStore } from '../../src/inbox/pg-store.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const ADMIN = { kind: 'human' as const, id: 'admin-1' };
const INTERVIEW = {
  roleName: 'Specjalista ds. zakupów materiałowych',
  department: 'zakupy',
  purpose: 'Porównywanie ofert i weryfikacja dostawców dla zamówień materiałowych',
  suppliers: ['Dostawcy materiałów', 'Dział produkcji'],
  inputs: ['Zapotrzebowanie', 'Oferty dostawców'],
  process: ['Porównanie ofert', 'Weryfikacja dostawcy', 'Przygotowanie zamówienia'],
  outputs: ['Zamówienie zakupu'],
  customers: ['Dział produkcji'],
  ownerRef: 'Kierownik zakupów',
};

let db: TestDb;
let pool: pg.Pool;
let sql: ReturnType<typeof createClient>;
let service: AiHrService;
let store: PgRoleDraftStore;
let inbox: PgInboxStore;
let hirePort: ReturnType<typeof createAgentHirePort>;
const approved = new Set<string>();
const audit = new FakeAuditSink();
let draftId = '';

beforeAll(async () => {
  db = await createTestDb('ai-hr-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 5 });
  sql = createClient(db.url);
  const secrets = new InMemorySecretStore();
  await secrets.set('kek-1', randomBytes(32));
  const logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
  const vault = new PiiVaultRepo(sql, new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => new Date(0) }));
  const repo = new AgentIdentityRepo(sql, vault);
  hirePort = createAgentHirePort({ identity: createPgIdentityPort(sql, repo) });
  store = new PgRoleDraftStore(pool);
  inbox = new PgInboxStore(pool, { rng: () => 1 });
  service = new AiHrService({
    clock: new FakeClock(new Date('2026-12-06T10:00:00Z')),
    store,
    inbox,
    // Decyzja człowieka jest symulowana zbiorem id (zapis decyzji w approvals ma własne testy inboxu).
    approvals: {
      async get(id) {
        const r = await inbox.get(id);
        return r ? { intentId: r.intentId, type: r.type, status: approved.has(id) ? 'approved_draft' : r.status } : null;
      },
    },
    hirePort,
    audit,
  });
});
afterAll(async () => {
  await pool.end();
  await sql.end();
  await db.drop();
});

// approvals.intent_id ma FK do intents; w produkcji intencje zakłada policy-engine.
async function seedIntent(intentId: string): Promise<void> {
  await pool.query(
    `INSERT INTO intents (id, type, envelope, status, requires_content_preview, decided_by, decided_at)
     VALUES ($1, $2, '{}'::jsonb, 'drafted', true, 'policy-engine', now()) ON CONFLICT (id) DO NOTHING`,
    [intentId, HIRE_INTENT],
  );
}

describe('AI HR: szkice ról (Postgres, migracja 0440)', () => {
  it('wywiad zapisuje szkic i jest idempotentny po odcisku (UNIQUE fingerprint)', async () => {
    const a = await service.submitInterview(INTERVIEW, ADMIN);
    draftId = a.draft.id;
    expect(a.replayed).toBe(false);
    expect(a.draft.status).toBe('draft');
    const again = await service.submitInterview(INTERVIEW, ADMIN);
    expect(again.replayed).toBe(true);
    expect(again.draft.id).toBe(a.draft.id);
    const { rows } = await pool.query('SELECT count(*)::int c FROM ai_hr_role_drafts');
    expect((rows[0] as { c: number }).c).toBe(1);
    const got = await store.get(a.draft.id);
    expect(got?.interview).toEqual(a.draft.interview);
    expect(got?.content.persona.id).toBe(a.draft.content.persona.id);
    expect(got?.createdAt).toBe('2026-12-06T10:00:00.000Z');
    expect((await store.list(10)).map((d) => d.id)).toContain(a.draft.id);
  });

  it('ograniczenia CHECK: hired wymaga tożsamości, nie-draft wymaga intencji, zły odcisk i status odrzucone', async () => {
    const base = `INSERT INTO ai_hr_role_drafts (id, fingerprint, status, interview, content, intent_id, hired_identity_id, created_by, created_at, updated_at)
      VALUES (gen_random_uuid(), $1, $2, '{}'::jsonb, '{}'::jsonb, $3, $4, 'x', now(), now())`;
    const fp = (c: string) => c.repeat(64);
    await expect(pool.query(base, [fp('a'), 'hired', null, null])).rejects.toThrow();
    await expect(pool.query(base, [fp('b'), 'draft', null, '00000000-0000-4000-8000-000000000001'])).rejects.toThrow();
    await expect(pool.query(base, [fp('c'), 'pending_approval', null, null])).rejects.toThrow();
    await expect(pool.query(base, [fp('d').replace('d', 'X'), 'draft', null, null])).rejects.toThrow();
    await expect(pool.query(base, [fp('e'), 'zwolniony', null, null])).rejects.toThrow();
  });

  it('prośba o zatrudnienie jest idempotentna i tworzy jedną pozycję w inboxie', async () => {
    await seedIntent(intentIdFor(draftId));
    const r1 = await service.requestHire(draftId, {}, ADMIN);
    expect(r1.draft.status).toBe('pending_approval');
    expect(r1.draft.intentId).toBe(intentIdFor(draftId));
    const r2 = await service.requestHire(draftId, {}, ADMIN);
    expect(r2.replayed).toBe(true);
    const { rows } = await pool.query('SELECT count(*)::int c FROM approvals WHERE intent_id = $1', [intentIdFor(draftId)]);
    expect((rows[0] as { c: number }).c).toBe(1);
  });

  it('zatrudnienie bez zatwierdzenia jest odrzucone, po zatwierdzeniu tworzy tożsamość i profil, powtórka nic nie dubluje', async () => {
    const draft = await service.getDraft(draftId);
    const approval = (await inbox.list({ limit: 50 })).find((x) => x.intentId === draft.intentId);
    expect(approval).toBeDefined();
    await expect(service.hire(draftId, { approvalId: approval!.id }, ADMIN)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(await store.get(draftId)).toMatchObject({ status: 'pending_approval', hiredIdentityId: null });

    approved.add(approval!.id);
    const h = await service.hire(draftId, { approvalId: approval!.id }, ADMIN);
    expect(h.replayed).toBe(false);
    expect(await store.get(draftId)).toMatchObject({ status: 'hired', hiredIdentityId: h.identityId });

    const ids = await pool.query('SELECT id FROM agent_identities');
    expect(ids.rows).toHaveLength(1);
    const prof = await pool.query('SELECT count(*)::int c FROM agent_profile_versions WHERE identity_id = $1 AND is_active', [h.identityId]);
    expect((prof.rows[0] as { c: number }).c).toBe(1);

    const again = await service.hire(draftId, { approvalId: approval!.id }, ADMIN);
    expect(again).toMatchObject({ replayed: true, identityId: h.identityId });
    expect((await pool.query('SELECT count(*)::int c FROM agent_identities')).rows[0]).toMatchObject({ c: 1 });
  });

  it('port zatrudnienia jest idempotentny wg draftId (retry nie tworzy drugiego agenta ani profilu)', async () => {
    // Agent z poprzedniego testu ma styl szkicu; port musi dostac styl wyraznie inny (prog podobienstwa 0.8).
    const style = { ...(await service.getDraft(draftId)).content.style, tone: 'direct' as const, traits: ['analityczny', 'skrupulatny'], phrases: ['licze koszty'], formality: 0.1, avgSentenceWords: 40 };
    const spec = { draftId: '11111111-2222-4333-8444-555555555555', jobTitle: 'Analityk kosztów', roleCode: 'cost_analyst', style, teamId: null };
    const first = await hirePort.hire(spec);
    const second = await hirePort.hire(spec);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.identityId).toBe(first.identityId);
    const prof = await pool.query('SELECT count(*)::int c FROM agent_profile_versions WHERE identity_id = $1', [first.identityId]);
    expect((prof.rows[0] as { c: number }).c).toBe(1);
  });

  it('brak szkicu daje NOT_FOUND', async () => {
    await expect(service.getDraft('99999999-9999-4999-8999-999999999999')).rejects.toBeInstanceOf(AiHrError);
  });

  it('uprawnienia app_rw: tylko kolumny stanu są aktualizowalne, brak DELETE', async () => {
    const q = async (s: string) => ((await pool.query(s)).rows[0] as { ok: boolean }).ok;
    expect(await q(`SELECT has_column_privilege('app_rw','ai_hr_role_drafts','status','UPDATE') ok`)).toBe(true);
    expect(await q(`SELECT has_column_privilege('app_rw','ai_hr_role_drafts','hired_identity_id','UPDATE') ok`)).toBe(true);
    for (const col of ['interview', 'content', 'fingerprint', 'created_by', 'created_at']) {
      expect(await q(`SELECT has_column_privilege('app_rw','ai_hr_role_drafts','${col}','UPDATE') ok`), `UPDATE ${col}`).toBe(false);
    }
    expect(await q(`SELECT has_table_privilege('app_rw','ai_hr_role_drafts','DELETE') ok`)).toBe(false);
  });
});
