// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgQmsStore } from '../../src/qms/store.js';
import type { CapaAction, Nonconformity, QmsReview } from '../../src/qms/types.js';
import { appRwCanDelete, appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgQmsStore;
const NOW = '2026-12-01T10:00:00.000Z';
const owner = randomUUID();
const human = randomUUID();

const nc = (over: Partial<Nonconformity> = {}): Nonconformity => ({
  id: randomUUID(), kind: 'process', title: 'Brak przegladu', severity: 'minor', ownerRef: owner, status: 'open', closedBy: null, closedAt: null, createdAt: NOW, ...over,
});
const capa = (ncId: string, over: Partial<CapaAction> = {}): CapaAction => ({
  id: randomUUID(), ncId, kind: 'corrective', title: 'Szkolenie', ownerRef: owner, dueOn: '2027-02-01', status: 'planned', verifiedBy: null, verifiedOn: null, createdAt: NOW, ...over,
});
const review = (period: string, over: Partial<QmsReview> = {}): QmsReview => ({
  id: randomUUID(), period, status: 'draft', openNcCount: 0, openCapaCount: 0, approvedBy: null, approvedAt: null, createdAt: NOW, ...over,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-qms-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgQmsStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgQmsStore (Postgres)', () => {
  it('migracje: tabele QMS istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('qms_nonconformities','qms_capa_actions','qms_reviews')`);
    expect(r.rows[0].c).toBe(3);
  });
  it('niezgodnosci: roundtrip, idempotencja (kind,title), zamkniecie wymaga czlowieka', async () => {
    const n = nc();
    expect((await s.ncs.insert(n, ['kind', 'title'])).created).toBe(true);
    expect(await s.ncs.get(n.id)).toEqual(n);
    const dup = await s.ncs.insert(nc(), ['kind', 'title']);
    expect(dup.created).toBe(false);
    expect(dup.row.id).toBe(n.id);
    await expect(s.ncs.update(n.id, { status: 'closed' })).rejects.toThrow();
    const closed = await s.ncs.update(n.id, { status: 'closed', closedBy: human, closedAt: NOW });
    expect(closed?.status).toBe('closed');
    expect(closed?.closedAt).toBe(NOW);
    expect((await s.ncs.list({ status: 'closed' })).length).toBe(1);
  });
  it('niezgodnosci: CHECK enumow i dlugosci tytulu, update warunkowy', async () => {
    await expect(s.ncs.insert(nc({ title: 'x', severity: 'fatal' as never }))).rejects.toThrow();
    await expect(s.ncs.insert(nc({ title: '' }))).rejects.toThrow();
    const n = nc({ title: 'Wyscig' });
    await s.ncs.insert(n);
    expect((await s.ncs.update(n.id, { status: 'analysis' }, { status: 'open' }))?.status).toBe('analysis');
    expect(await s.ncs.update(n.id, { status: 'open' }, { status: 'open' })).toBeUndefined();
  });
  it('CAPA: roundtrip dat, unikalnosc, FK, weryfikacja przez czlowieka', async () => {
    const n = nc({ title: 'Pod CAPA' });
    await s.ncs.insert(n);
    const c = capa(n.id);
    const ins = await s.capas.insert(c, ['ncId', 'kind', 'title']);
    expect(ins.row.dueOn).toBe('2027-02-01');
    expect((await s.capas.insert(capa(n.id), ['ncId', 'kind', 'title'])).created).toBe(false);
    await expect(s.capas.insert(capa(randomUUID(), { title: 'Sierota' }))).rejects.toThrow();
    await expect(s.capas.update(c.id, { status: 'verified' })).rejects.toThrow();
    const v = await s.capas.update(c.id, { status: 'verified', verifiedBy: human, verifiedOn: '2027-03-01' });
    expect(v?.verifiedOn).toBe('2027-03-01');
  });
  it('przeglady: okres RRRR-H1/H2 i unikalnosc, zatwierdza czlowiek, liczniki >= 0', async () => {
    const r = review('2026-H2');
    expect((await s.reviews.insert(r, ['period'])).created).toBe(true);
    expect((await s.reviews.insert(review('2026-H2'), ['period'])).row.id).toBe(r.id);
    await expect(s.reviews.insert(review('2026-H3'))).rejects.toThrow();
    await expect(s.reviews.insert(review('2027-H1', { openNcCount: -1 }))).rejects.toThrow();
    await expect(s.reviews.update(r.id, { status: 'approved' })).rejects.toThrow();
    const ok = await s.reviews.update(r.id, { status: 'approved', approvedBy: human, approvedAt: NOW, openNcCount: 2 });
    expect(ok?.status).toBe('approved');
    expect(ok?.openNcCount).toBe(2);
  });
  it('REVOKE DELETE: app_rw bez DELETE, UPDATE tylko na wskazanych kolumnach', async () => {
    for (const t of ['qms_nonconformities', 'qms_capa_actions', 'qms_reviews']) expect(await appRwCanDelete(pool, t)).toBe(false);
    expect(await appRwUpdatableColumns(pool, 'qms_nonconformities')).toEqual(['closed_at', 'closed_by', 'status']);
    expect(await appRwUpdatableColumns(pool, 'qms_capa_actions')).toEqual(['status', 'verified_by', 'verified_on']);
  });
});
