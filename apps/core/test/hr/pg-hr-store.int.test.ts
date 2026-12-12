// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgHrStore } from '../../src/hr/store.js';
import type { Candidate, Position } from '../../src/hr/types.js';
import { appRwCanDelete, appRwUpdatableColumns, tableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgHrStore;
const NOW = '2026-12-01T10:00:00.000Z';
const PAST = '2026-01-01T00:00:00.000Z';
const FUTURE = '2028-01-01T00:00:00.000Z';
const human = randomUUID();

const position = (): Position => ({ id: randomUUID(), title: 'Analityk', status: 'open', openedAt: NOW });
const candidate = (positionId: string, over: Partial<Candidate> = {}): Candidate => ({
  id: randomUUID(), positionId, personRef: randomUUID(), legalBasis: 'consent', retentionUntil: FUTURE, status: 'registered', recommendation: null, decidedBy: null, registeredAt: NOW, anonymizedAt: null, ...over,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-hr-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgHrStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgHrStore (Postgres)', () => {
  it('migracje: tabele HR istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('hr_positions','hr_candidates','hr_interviews','hr_onboarding_items','hr_leave_requests')`);
    expect(r.rows[0].c).toBe(5);
  });
  it('stanowisko: roundtrip, brak = undefined, CHECK tytulu i statusu', async () => {
    const p = position();
    await s.insertPosition(p);
    expect(await s.getPosition(p.id)).toEqual(p);
    expect(await s.getPosition(randomUUID())).toBeUndefined();
    await expect(s.insertPosition({ ...position(), title: '' })).rejects.toThrow();
    await expect(s.insertPosition({ ...position(), status: 'x' as never })).rejects.toThrow();
  });
  it('kandydat: roundtrip, idempotencja po (stanowisko, osoba), update', async () => {
    const p = position();
    await s.insertPosition(p);
    const c = candidate(p.id);
    const first = await s.insertCandidate(c);
    expect(first.created).toBe(true);
    expect(first.candidate).toEqual(c);
    const dup = await s.insertCandidate(candidate(p.id, { personRef: c.personRef }));
    expect(dup.created).toBe(false);
    expect(dup.candidate.id).toBe(c.id);
    const upd = await s.updateCandidate(c.id, { status: 'screened', recommendation: 'advance', decidedBy: human });
    expect(upd?.status).toBe('screened');
    expect(upd?.recommendation).toBe('advance');
    expect(await s.updateCandidate(randomUUID(), { status: 'rejected' })).toBeUndefined();
    await expect(s.insertCandidate(candidate(randomUUID()))).rejects.toThrow();
    await expect(s.insertCandidate(candidate(p.id, { legalBasis: 'whim' as never }))).rejects.toThrow();
  });
  it('RODO/PII: tabele nie maja kolumn z danymi osobowymi, tylko person_ref (uuid do pii_vault)', async () => {
    const cols = [...(await tableColumns(pool, 'hr_candidates')), ...(await tableColumns(pool, 'hr_onboarding_items')), ...(await tableColumns(pool, 'hr_leave_requests'))];
    for (const bad of ['name', 'first_name', 'last_name', 'email', 'phone', 'pesel', 'address', 'cv']) expect(cols).not.toContain(bad);
    expect(cols).toContain('person_ref');
    const fk = await pool.query(
      `SELECT count(*)::int c FROM information_schema.table_constraints WHERE table_name = 'hr_candidates' AND constraint_type = 'FOREIGN KEY'`,
    );
    expect(fk.rows[0].c).toBe(1); // tylko stanowisko; person_ref nie jest FK (anonimizacja zeruje odnosnik)
  });
  it('anonimizacja: CHECK (anonymized = person_ref NULL), retencja pomija zatrudnionych, RODO obejmuje wszystkich', async () => {
    const p = position();
    await s.insertPosition(p);
    await expect(pool.query(`UPDATE hr_candidates SET status = 'anonymized' WHERE id = $1`, [(await s.insertCandidate(candidate(p.id))).candidate.id])).rejects.toThrow();
    const expired = (await s.insertCandidate(candidate(p.id, { retentionUntil: PAST }))).candidate;
    const hired = (await s.insertCandidate(candidate(p.id, { retentionUntil: PAST }))).candidate;
    await s.updateCandidate(hired.id, { status: 'hired' });
    const alive = (await s.insertCandidate(candidate(p.id))).candidate;
    expect(await s.anonymizeExpired(NOW)).toBe(1);
    const e = await s.getCandidate(expired.id);
    expect(e?.status).toBe('anonymized');
    expect(e?.personRef).toBeNull();
    expect(e?.anonymizedAt).toBe(NOW);
    expect((await s.getCandidate(hired.id))?.status).toBe('hired');
    expect(await s.anonymizeExpired(NOW)).toBe(0);
    expect(await s.anonymizeByPerson(hired.personRef as string, NOW)).toBe(1);
    expect((await s.getCandidate(hired.id))?.personRef).toBeNull();
    expect((await s.getCandidate(alive.id))?.status).toBe('registered');
  });
  it('rozmowy: idempotencja po (kandydat, termin), lista posortowana, FK', async () => {
    const p = position();
    await s.insertPosition(p);
    const c = (await s.insertCandidate(candidate(p.id))).candidate;
    const mk = (slotAt: string) => ({ id: randomUUID(), candidateId: c.id, slotAt, status: 'scheduled' as const, createdAt: NOW });
    const a = await s.insertInterview(mk('2026-12-10T09:00:00.000Z'));
    expect(a.created).toBe(true);
    expect((await s.insertInterview(mk('2026-12-10T09:00:00.000Z'))).created).toBe(false);
    await s.insertInterview(mk('2026-12-09T09:00:00.000Z'));
    expect((await s.listInterviews(c.id)).map((i) => i.slotAt)).toEqual(['2026-12-09T09:00:00.000Z', '2026-12-10T09:00:00.000Z']);
    await expect(s.insertInterview({ ...mk('2026-12-11T09:00:00.000Z'), candidateId: randomUUID() })).rejects.toThrow();
  });
  it('onboarding: checklista raz na osobe, ukonczenie idempotentne (completed_at zostaje)', async () => {
    const person = randomUUID();
    const rows = (['accounts', 'equipment_sale', 'trainings'] as const).map((item) => ({ personId: person, item, status: 'todo' as const, createdAt: NOW, completedAt: null }));
    const a = await s.insertOnboarding(rows);
    expect(a.created).toBe(true);
    expect(a.rows.length).toBe(3);
    expect((await s.insertOnboarding(rows)).created).toBe(false);
    const d1 = await s.completeOnboardingItem(person, 'accounts', NOW);
    expect(d1?.status).toBe('done');
    const d2 = await s.completeOnboardingItem(person, 'accounts', '2026-12-05T00:00:00.000Z');
    expect(d2?.completedAt).toBe(NOW);
    expect(await s.completeOnboardingItem(randomUUID(), 'accounts', NOW)).toBeUndefined();
    await expect(pool.query(`INSERT INTO hr_onboarding_items (person_id, item, status, created_at) VALUES ($1, 'x', 'todo', now())`, [person])).rejects.toThrow();
  });
  it('urlopy: unikalnosc, CHECK dat, decyzja raz, brak samo-zatwierdzenia', async () => {
    const person = randomUUID();
    const l = { id: randomUUID(), personId: person, fromDate: '2026-12-20', toDate: '2026-12-24', status: 'requested' as const, decidedBy: null, createdAt: NOW, decidedAt: null };
    const ins = await s.insertLeave(l);
    expect(ins.created).toBe(true);
    expect(ins.leave.fromDate).toBe('2026-12-20');
    expect((await s.insertLeave({ ...l, id: randomUUID() })).leave.id).toBe(l.id);
    await expect(s.insertLeave({ ...l, id: randomUUID(), fromDate: '2026-12-25', toDate: '2026-12-24' })).rejects.toThrow();
    await expect(s.decideLeave(l.id, 'approved', person, NOW)).rejects.toThrow();
    const ok = await s.decideLeave(l.id, 'approved', human, NOW);
    expect(ok?.status).toBe('approved');
    expect(ok?.decidedBy).toBe(human);
    expect(await s.decideLeave(l.id, 'rejected', human, NOW)).toBeUndefined();
    expect((await s.getLeave(l.id))?.status).toBe('approved');
  });
  it('RODO: eraseEmployeeData usuwa urlopy i checkliste tylko tej osoby', async () => {
    const a = randomUUID();
    const b = randomUUID();
    for (const p of [a, b]) {
      await s.insertOnboarding([{ personId: p, item: 'accounts', status: 'todo', createdAt: NOW, completedAt: null }]);
      await s.insertLeave({ id: randomUUID(), personId: p, fromDate: '2027-01-10', toDate: '2027-01-11', status: 'requested', decidedBy: null, createdAt: NOW, decidedAt: null });
    }
    expect(await s.eraseEmployeeData(a)).toBe(2);
    expect(await s.listOnboarding(a)).toEqual([]);
    expect((await s.listOnboarding(b)).length).toBe(1);
    expect(await s.eraseEmployeeData(a)).toBe(0);
  });
  it('uprawnienia app_rw: DELETE tylko na onboarding/urlopach (RODO), reszta bez DELETE', async () => {
    expect(await appRwCanDelete(pool, 'hr_onboarding_items')).toBe(true);
    expect(await appRwCanDelete(pool, 'hr_leave_requests')).toBe(true);
    for (const t of ['hr_positions', 'hr_candidates', 'hr_interviews']) expect(await appRwCanDelete(pool, t)).toBe(false);
    expect(await appRwUpdatableColumns(pool, 'hr_candidates')).toEqual(['anonymized_at', 'decided_by', 'person_ref', 'recommendation', 'status']);
    expect(await appRwUpdatableColumns(pool, 'hr_leave_requests')).toEqual(['decided_at', 'decided_by', 'status']);
  });
});
