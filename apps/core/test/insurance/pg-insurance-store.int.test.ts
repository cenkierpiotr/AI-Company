// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgInsuranceStore } from '../../src/insurance/store.js';
import type { Claim, InsPolicy, Renewal } from '../../src/insurance/types.js';
import { appRwCanDelete, appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgInsuranceStore;
const NOW = '2026-12-01T10:00:00.000Z';
const owner = randomUUID();
const human = randomUUID();

const pol = (number: string, over: Partial<InsPolicy> = {}): InsPolicy => ({
  id: randomUUID(), number, kind: 'property', insurer: 'Ubezpieczyciel', startOn: '2026-01-01', endOn: '2026-12-31', ownerRef: owner, status: 'active', cancelledBy: null, cancelledAt: null, createdAt: NOW, ...over,
});
const claim = (policyId: string, over: Partial<Claim> = {}): Claim => ({
  id: randomUUID(), policyId, occurredOn: '2026-06-10', category: 'damage', status: 'draft', submittedBy: null, submittedAt: null, resolvedBy: null, resolvedOn: null, createdAt: NOW, ...over,
});
const renewal = (policyId: string, over: Partial<Renewal> = {}): Renewal => ({
  id: randomUUID(), policyId, renewalOn: '2027-01-01', status: 'planned', decision: null, decidedBy: null, decidedAt: null, createdAt: NOW, ...over,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-insurance-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgInsuranceStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgInsuranceStore (Postgres)', () => {
  it('migracje: tabele ins_* istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('ins_policies','ins_claims','ins_renewals')`);
    expect(r.rows[0].c).toBe(3);
  });
  it('polisy: roundtrip dat, unikalny numer, CHECK dat i formatu numeru', async () => {
    const p = pol('OC/2026-001');
    expect((await s.policies.insert(p, ['number'])).created).toBe(true);
    expect(await s.policies.get(p.id)).toEqual(p);
    expect((await s.policies.insert(pol('OC/2026-001'), ['number'])).row.id).toBe(p.id);
    await expect(s.policies.insert(pol('OC/2026-002', { endOn: '2026-01-01' }))).rejects.toThrow();
    await expect(s.policies.insert(pol('oc 1'))).rejects.toThrow();
    await expect(s.policies.insert(pol('OC/2026-003', { kind: 'life' as never }))).rejects.toThrow();
  });
  it('polisy: anulowanie wymaga cancelled_by i cancelled_at', async () => {
    const p = pol('MAJ-100');
    await s.policies.insert(p);
    await expect(s.policies.update(p.id, { status: 'cancelled' })).rejects.toThrow();
    const c = await s.policies.update(p.id, { status: 'cancelled', cancelledBy: human, cancelledAt: NOW });
    expect(c?.status).toBe('cancelled');
    expect(await s.policies.update(p.id, { status: 'active' }, { status: 'active' })).toBeUndefined();
  });
  it('szkody: unikalnosc (polisa, dzien, kategoria), FK, zgloszenie i rozstrzygniecie przez czlowieka', async () => {
    const p = pol('CYB-200', { kind: 'cyber' });
    await s.policies.insert(p);
    const c = claim(p.id);
    const key = ['policyId', 'occurredOn', 'category'] as const;
    const ins = await s.claims.insert(c, key);
    expect(ins.row.occurredOn).toBe('2026-06-10');
    expect((await s.claims.insert(claim(p.id), key)).created).toBe(false);
    await expect(s.claims.insert(claim(randomUUID(), { category: 'theft' }))).rejects.toThrow();
    await expect(s.claims.update(c.id, { status: 'submitted' })).rejects.toThrow();
    const sub = await s.claims.update(c.id, { status: 'submitted', submittedBy: human, submittedAt: NOW });
    expect(sub?.submittedAt).toBe(NOW);
    await expect(s.claims.update(c.id, { status: 'settled' })).rejects.toThrow();
    const res = await s.claims.update(c.id, { status: 'settled', resolvedBy: human, resolvedOn: '2026-07-01' });
    expect(res?.resolvedOn).toBe('2026-07-01');
  });
  it('odnowienia: jedno na (polisa, termin), decyzja spojna z decided_by', async () => {
    const p = pol('FLT-300', { kind: 'fleet' });
    await s.policies.insert(p);
    const r = renewal(p.id);
    expect((await s.renewals.insert(r, ['policyId', 'renewalOn'])).created).toBe(true);
    expect((await s.renewals.insert(renewal(p.id), ['policyId', 'renewalOn'])).row.id).toBe(r.id);
    await expect(s.renewals.update(r.id, { status: 'decided' })).rejects.toThrow();
    await expect(s.renewals.update(r.id, { decision: 'renew' })).rejects.toThrow();
    const d = await s.renewals.update(r.id, { status: 'decided', decision: 'renew', decidedBy: human, decidedAt: NOW });
    expect(d?.decision).toBe('renew');
    await expect(s.renewals.insert(renewal(randomUUID(), { renewalOn: '2027-02-01' }))).rejects.toThrow();
  });
  it('REVOKE DELETE: app_rw bez DELETE, UPDATE tylko na wskazanych kolumnach', async () => {
    for (const t of ['ins_policies', 'ins_claims', 'ins_renewals']) expect(await appRwCanDelete(pool, t)).toBe(false);
    expect(await appRwUpdatableColumns(pool, 'ins_policies')).toEqual(['cancelled_at', 'cancelled_by', 'status']);
    expect(await appRwUpdatableColumns(pool, 'ins_renewals')).toEqual(['decided_at', 'decided_by', 'decision', 'status']);
  });
});
