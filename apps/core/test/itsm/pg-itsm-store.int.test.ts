// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgItsmStore } from '../../src/itsm/store.js';
import type { Change, Ticket } from '../../src/itsm/types.js';
import { appRwCanDelete, appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgItsmStore;
const NOW = '2026-12-01T10:00:00.000Z';
const requester = randomUUID();
const human = randomUUID();

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: randomUUID(), kind: 'incident', title: 'Awaria VPN', priority: 'p2', requesterRef: requester, openedOn: '2026-12-01', status: 'new',
  dueAt: '2026-12-01T18:00:00.000Z', resolvedAt: null, closedBy: null, closedAt: null, createdAt: NOW, ...over,
});
const change = (ticketId: string, over: Partial<Change> = {}): Change => ({ id: randomUUID(), ticketId, risk: 'low', status: 'draft', decidedBy: null, decidedAt: null, createdAt: NOW, ...over });

beforeAll(async () => {
  db = await createTestDb('w10b-pg-itsm-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgItsmStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const KEY = ['kind', 'title', 'requesterRef', 'openedOn'] as const;

describe('PgItsmStore (Postgres)', () => {
  it('migracje: tabele ITSM istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('itsm_tickets','itsm_changes')`);
    expect(r.rows[0].c).toBe(2);
  });
  it('zgloszenia: roundtrip (data jako RRRR-MM-DD), idempotencja po kluczu zgloszenia', async () => {
    const t = ticket();
    expect((await s.tickets.insert(t, KEY)).created).toBe(true);
    const got = await s.tickets.get(t.id);
    expect(got?.title).toBe(t.title);
    expect(got?.dueAt).toBe(t.dueAt);
    const dup = await s.tickets.insert(ticket(), KEY);
    expect(dup.created).toBe(false);
    expect(dup.row.id).toBe(t.id);
    expect((await s.tickets.insert(ticket({ openedOn: '2026-12-02' }), KEY)).created).toBe(true);
    expect((await s.tickets.list({ kind: 'incident' })).length).toBe(2);
  });
  it('zgloszenia: CHECK - zamkniecie wymaga closed_by, resolved wymaga resolved_at, enumy', async () => {
    const t = ticket({ title: 'Cykl zycia' });
    await s.tickets.insert(t);
    await expect(s.tickets.update(t.id, { status: 'resolved' })).rejects.toThrow();
    const res = await s.tickets.update(t.id, { status: 'resolved', resolvedAt: NOW });
    expect(res?.status).toBe('resolved');
    await expect(s.tickets.update(t.id, { status: 'closed' })).rejects.toThrow();
    const cl = await s.tickets.update(t.id, { status: 'closed', closedBy: human, closedAt: NOW });
    expect(cl?.closedBy).toBe(human);
    await expect(s.tickets.insert(ticket({ title: 'Zly', priority: 'p9' as never }))).rejects.toThrow();
  });
  it('zmiany: jedna zmiana na zgloszenie, FK, decyzja tylko z decided_by', async () => {
    const t = ticket({ title: 'Pod zmiane', kind: 'change' });
    await s.tickets.insert(t);
    const c = change(t.id);
    expect((await s.changes.insert(c, ['ticketId'])).created).toBe(true);
    expect((await s.changes.insert(change(t.id), ['ticketId'])).row.id).toBe(c.id);
    await expect(s.changes.insert(change(randomUUID()))).rejects.toThrow();
    await expect(s.changes.update(c.id, { status: 'approved' })).rejects.toThrow();
    const ok = await s.changes.update(c.id, { status: 'approved', decidedBy: human, decidedAt: NOW });
    expect(ok?.status).toBe('approved');
    expect(ok?.decidedAt).toBe(NOW);
    await expect(s.changes.update(c.id, { status: 'proposed' })).rejects.toThrow();
  });
  it('REVOKE DELETE: app_rw bez DELETE, UPDATE tylko na wskazanych kolumnach', async () => {
    expect(await appRwCanDelete(pool, 'itsm_tickets')).toBe(false);
    expect(await appRwCanDelete(pool, 'itsm_changes')).toBe(false);
    expect(await appRwUpdatableColumns(pool, 'itsm_tickets')).toEqual(['closed_at', 'closed_by', 'resolved_at', 'status']);
    expect(await appRwUpdatableColumns(pool, 'itsm_changes')).toEqual(['decided_at', 'decided_by', 'risk', 'status']);
  });
});
