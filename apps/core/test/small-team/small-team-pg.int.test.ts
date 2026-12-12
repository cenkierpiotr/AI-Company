// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { FakeClock } from '@acos/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTemplateProject, type CustomRoleRequest } from '../../src/ai-hr/custom-role.js';
import { PgCustomRoleStore, type CustomRoleDraft } from '../../src/ai-hr/custom-role-store.js';
import { PgSmallTeamStore, type SmallTeamApplication } from '../../src/small-team/store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const REQ: CustomRoleRequest = { roleName: 'Koordynator zwrotów', position: 'Koordynator', duties: ['Przyjmuje zgłoszenia zwrotów'], ownerRef: 'Kierownik obsługi' };
const FP = 'a'.repeat(64);

let db: TestDb;
let pool: pg.Pool;

beforeAll(async () => {
  db = await createTestDb('small-team-pg', true);
  pool = new pg.Pool({ connectionString: db.url, max: 3 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('small_team_applications (Postgres, migracja 0604)', () => {
  const app: SmallTeamApplication = {
    id: '00000000-0000-4000-8000-000000000001',
    fingerprint: FP,
    preset: 'boss_support',
    answers: { invoices: true },
    roleCodes: ['invoice_clerk'],
    hrDraftIds: ['10000000-0000-4000-8000-000000000001'],
    appliedBy: 'admin-1',
    appliedAt: new FakeClock(new Date('2026-12-12T10:00:00Z')).now().toISOString(),
  };

  it('zapis i odczyt po odcisku; powtórny zapis nic nie dubluje', async () => {
    const store = new PgSmallTeamStore(pool);
    await store.save(app);
    await store.save({ ...app, id: '00000000-0000-4000-8000-000000000002' });
    expect((await pool.query('SELECT count(*)::int c FROM small_team_applications')).rows[0]).toMatchObject({ c: 1 });
    const got = await store.findByFingerprint(FP);
    expect(got).toEqual(app);
  });

  it('CHECK: zły odcisk i nieznany preset są odrzucane; app_rw bez UPDATE/DELETE', async () => {
    const ins = `INSERT INTO small_team_applications (id, fingerprint, preset, role_codes, hr_draft_ids, applied_by, applied_at) VALUES (gen_random_uuid(), $1, $2, '[]'::jsonb, '[]'::jsonb, 'x', now())`;
    await expect(pool.query(ins, ['X'.repeat(64), 'boss_support'])).rejects.toThrow();
    await expect(pool.query(ins, ['b'.repeat(64), 'inny'])).rejects.toThrow();
    const q = async (s: string) => ((await pool.query(s)).rows[0] as { ok: boolean }).ok;
    expect(await q(`SELECT has_table_privilege('app_rw','small_team_applications','UPDATE') ok`)).toBe(false);
    expect(await q(`SELECT has_table_privilege('app_rw','small_team_applications','DELETE') ok`)).toBe(false);
  });
});

describe('ai_hr_custom_role_drafts (Postgres, migracja 0603)', () => {
  it('zapis, odczyt, decyzja przez UPSERT i unikalny odcisk', async () => {
    const store = new PgCustomRoleStore(pool);
    const draft: CustomRoleDraft = {
      id: '00000000-0000-4000-8000-0000000000a1',
      fingerprint: 'c'.repeat(64),
      status: 'draft',
      request: REQ,
      project: buildTemplateProject(REQ),
      source: 'template',
      warnings: ['llm_unavailable'],
      createdBy: 'admin-1',
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    await store.save(draft);
    expect(await store.get(draft.id)).toEqual(draft);
    expect((await store.findByFingerprint(draft.fingerprint))?.id).toBe(draft.id);
    const decided = { ...draft, status: 'approved' as const, decidedBy: 'admin-1', decidedAt: '2026-12-12T11:00:00.000Z', updatedAt: '2026-12-12T11:00:00.000Z' };
    await store.save(decided);
    expect((await store.get(draft.id))?.status).toBe('approved');
    await expect(store.save({ ...draft, id: '00000000-0000-4000-8000-0000000000a2' })).rejects.toThrow();
    // CHECK: draft nie moze miec decyzji.
    await expect(pool.query(`UPDATE ai_hr_custom_role_drafts SET status = 'draft' WHERE id = $1`, [draft.id])).rejects.toThrow();
    expect((await store.list(10)).length).toBe(1);
  });
});
