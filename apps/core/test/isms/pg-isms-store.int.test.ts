// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgIsmsStore } from '../../src/isms/store.js';
import type { Asset, ContinuityPlan, PlanTest, SoaDeclaration, SoaEntry } from '../../src/isms/types.js';
import { appRwCanDelete, appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgIsmsStore;
const NOW = '2026-12-01T10:00:00.000Z';
const owner = randomUUID();
const human = randomUUID();

const asset = (over: Partial<Asset> = {}): Asset => ({
  id: randomUUID(), kind: 'hardware', title: 'Serwer A', ownerRef: owner, classification: 'internal', status: 'active', retiredBy: null, retiredAt: null, createdAt: NOW, ...over,
});
const decl = (version: number, over: Partial<SoaDeclaration> = {}): SoaDeclaration => ({ id: randomUUID(), version, status: 'draft', acceptedBy: null, acceptedAt: null, createdAt: NOW, ...over });
const plan = (over: Partial<ContinuityPlan> = {}): ContinuityPlan => ({
  id: randomUUID(), kind: 'bcp', title: 'Plan 1', assetId: null, rtoClass: 'tier1', testIntervalDays: 365, ownerRef: owner, status: 'active', createdAt: NOW, ...over,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-isms-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgIsmsStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgIsmsStore (Postgres)', () => {
  it('migracje: wszystkie tabele ISMS istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('isms_assets','isms_soa_declarations','isms_soa_entries','isms_continuity_plans','isms_plan_tests')`);
    expect(r.rows[0].c).toBe(5);
  });
  it('aktywa: roundtrip, idempotencja po (kind,title), update warunkowy', async () => {
    const a = asset();
    const ins = await s.assets.insert(a, ['kind', 'title']);
    expect(ins.created).toBe(true);
    expect(await s.assets.get(a.id)).toEqual(a);
    const dup = await s.assets.insert(asset({ id: randomUUID() }), ['kind', 'title']);
    expect(dup.created).toBe(false);
    expect(dup.row.id).toBe(a.id);
    const up = await s.assets.update(a.id, { classification: 'confidential' }, { status: 'active' });
    expect(up?.classification).toBe('confidential');
    expect(await s.assets.update(a.id, { classification: 'restricted' }, { status: 'retired' })).toBeUndefined();
    expect((await s.assets.list({ kind: 'hardware' })).length).toBe(1);
  });
  it('aktywa: CHECK retired wymaga retired_by i retired_at, enumy odrzucane', async () => {
    const a = asset({ title: 'Inny' });
    await s.assets.insert(a);
    await expect(s.assets.update(a.id, { status: 'retired' })).rejects.toThrow();
    const r = await s.assets.update(a.id, { status: 'retired', retiredBy: human, retiredAt: NOW });
    expect(r?.status).toBe('retired');
    await expect(s.assets.insert(asset({ title: 'Zly', classification: 'tajne' as never }))).rejects.toThrow();
    await expect(s.assets.insert(asset({ title: '' }))).rejects.toThrow();
  });
  it('SoA: jedna otwarta deklaracja naraz, accepted wymaga accepted_by', async () => {
    const d1 = decl(1);
    expect((await s.declarations.insert(d1, ['version'])).created).toBe(true);
    await expect(s.declarations.insert(decl(2))).rejects.toThrow();
    await expect(s.declarations.update(d1.id, { status: 'accepted' })).rejects.toThrow();
    const acc = await s.declarations.update(d1.id, { status: 'accepted', acceptedBy: human, acceptedAt: NOW });
    expect(acc?.status).toBe('accepted');
    expect((await s.declarations.insert(decl(2))).created).toBe(true);
    expect((await s.declarations.insert(decl(1, { id: randomUUID() }), ['version'])).created).toBe(false);
  });
  it('SoA: wpisy - CHECK zastosowalnosci, format control_ref, unikalnosc, FK', async () => {
    const d = (await s.declarations.list({ version: 2 }))[0] as SoaDeclaration;
    const e = (over: Partial<SoaEntry> = {}): SoaEntry => ({
      id: randomUUID(), declarationId: d.id, controlRef: 'A.5.1', applicable: true, implementation: 'implemented', exclusionReason: null, createdAt: NOW, ...over,
    });
    expect((await s.entries.insert(e(), ['declarationId', 'controlRef'])).created).toBe(true);
    expect((await s.entries.insert(e(), ['declarationId', 'controlRef'])).created).toBe(false);
    await expect(s.entries.insert(e({ controlRef: 'X.1' }))).rejects.toThrow();
    await expect(s.entries.insert(e({ controlRef: 'A.5.2', implementation: null }))).rejects.toThrow();
    await expect(s.entries.insert(e({ controlRef: 'A.5.3', applicable: false, implementation: null, exclusionReason: null }))).rejects.toThrow();
    const ok = await s.entries.insert(e({ controlRef: 'A.5.4', applicable: false, implementation: null, exclusionReason: 'not_in_scope' }));
    expect(ok.row.exclusionReason).toBe('not_in_scope');
    await expect(s.entries.insert(e({ controlRef: 'A.5.5', declarationId: randomUUID() }))).rejects.toThrow();
  });
  it('plany BCP/DR i testy: roundtrip, daty, jeden test na (plan, dzien), wynik wymaga czlowieka', async () => {
    const a = asset({ title: 'Do planu' });
    await s.assets.insert(a);
    const p = plan({ assetId: a.id });
    expect((await s.plans.insert(p, ['kind', 'title'])).created).toBe(true);
    expect((await s.plans.insert(plan(), ['kind', 'title'])).created).toBe(false);
    await expect(s.plans.insert(plan({ title: 'Za rzadko', testIntervalDays: 10 }))).rejects.toThrow();
    await expect(s.plans.insert(plan({ title: 'Bez aktywa', assetId: randomUUID() }))).rejects.toThrow();
    const t: PlanTest = { id: randomUUID(), planId: p.id, plannedOn: '2027-01-15', status: 'planned', executedBy: null, executedOn: null, createdAt: NOW };
    const ins = await s.tests.insert(t, ['planId', 'plannedOn']);
    expect(ins.row.plannedOn).toBe('2027-01-15');
    expect((await s.tests.insert({ ...t, id: randomUUID() }, ['planId', 'plannedOn'])).created).toBe(false);
    await expect(s.tests.update(t.id, { status: 'passed' })).rejects.toThrow();
    const done = await s.tests.update(t.id, { status: 'passed', executedBy: human, executedOn: '2027-01-15' });
    expect(done?.executedOn).toBe('2027-01-15');
  });
  it('REVOKE DELETE: app_rw nie ma DELETE, UPDATE tylko na wskazanych kolumnach', async () => {
    for (const t of ['isms_assets', 'isms_soa_declarations', 'isms_soa_entries', 'isms_continuity_plans', 'isms_plan_tests']) {
      expect(await appRwCanDelete(pool, t)).toBe(false);
    }
    expect(await appRwUpdatableColumns(pool, 'isms_assets')).toEqual(['classification', 'retired_at', 'retired_by', 'status']);
    expect(await appRwUpdatableColumns(pool, 'isms_continuity_plans')).toEqual(['status']);
  });
});
