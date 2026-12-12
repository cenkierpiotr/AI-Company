// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgPoliciesStore } from '../../src/policies/store.js';
import type { Acknowledgement, PolicyDoc, PolicyVersion } from '../../src/policies/types.js';
import { appRwCanDelete, appRwUpdatableColumns } from '../mgmt-kit/pg-priv.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let s: PgPoliciesStore;
const NOW = '2026-12-01T10:00:00.000Z';
const owner = randomUUID();
const human = randomUUID();

const doc = (code: string, over: Partial<PolicyDoc> = {}): PolicyDoc => ({ id: randomUUID(), code, kind: 'policy', title: 'Polityka', ownerRef: owner, status: 'active', createdAt: NOW, ...over });
const ver = (documentId: string, version: number, over: Partial<PolicyVersion> = {}): PolicyVersion => ({
  id: randomUUID(), documentId, version, contentRef: `policies/pol-${version}.md`, status: 'draft', publishedBy: null, publishedAt: null, createdAt: NOW, ...over,
});

beforeAll(async () => {
  db = await createTestDb('w10b-pg-policies-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  s = new PgPoliciesStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgPoliciesStore (Postgres)', () => {
  it('migracje: tabele pol_* istnieja', async () => {
    const r = await pool.query(`SELECT count(*)::int c FROM information_schema.tables WHERE table_name IN ('pol_documents','pol_versions','pol_acknowledgements')`);
    expect(r.rows[0].c).toBe(3);
  });
  it('dokumenty: roundtrip, unikalny kod, CHECK kod vs rodzaj', async () => {
    const d = doc('POL-001');
    expect((await s.docs.insert(d, ['code'])).created).toBe(true);
    expect(await s.docs.get(d.id)).toEqual(d);
    expect((await s.docs.insert(doc('POL-001'), ['code'])).row.id).toBe(d.id);
    await expect(s.docs.insert(doc('PRC-001', { kind: 'policy' }))).rejects.toThrow();
    await expect(s.docs.insert(doc('POL-002', { kind: 'procedure' }))).rejects.toThrow();
    await expect(s.docs.insert(doc('XXX-001'))).rejects.toThrow();
    expect((await s.docs.insert(doc('PRC-001', { kind: 'procedure' }))).created).toBe(true);
    const r = await s.docs.update(d.id, { status: 'retired' });
    expect(r?.status).toBe('retired');
  });
  it('wersje: unikalnosc (dokument, wersja), jedna otwarta i jedna opublikowana, publikacja przez czlowieka', async () => {
    const d = doc('POL-010');
    await s.docs.insert(d);
    const v1 = ver(d.id, 1);
    expect((await s.versions.insert(v1, ['documentId', 'version'])).created).toBe(true);
    expect((await s.versions.insert(ver(d.id, 1), ['documentId', 'version'])).created).toBe(false);
    await expect(s.versions.insert(ver(d.id, 2))).rejects.toThrow();
    await expect(s.versions.update(v1.id, { status: 'published' })).rejects.toThrow();
    const pub = await s.versions.update(v1.id, { status: 'published', publishedBy: human, publishedAt: NOW });
    expect(pub?.publishedAt).toBe(NOW);
    const v2 = ver(d.id, 2);
    await s.versions.insert(v2);
    await expect(s.versions.update(v2.id, { status: 'published', publishedBy: human, publishedAt: NOW })).rejects.toThrow();
    await s.versions.update(v1.id, { status: 'superseded' });
    const pub2 = await s.versions.update(v2.id, { status: 'published', publishedBy: human, publishedAt: NOW });
    expect(pub2?.status).toBe('published');
  });
  it('wersje: content_ref tylko jako bezpieczna sciezka, FK do dokumentu', async () => {
    const d = doc('POL-011');
    await s.docs.insert(d);
    await expect(s.versions.insert(ver(d.id, 1, { contentRef: '../etc/passwd' }))).rejects.toThrow();
    await expect(s.versions.insert(ver(d.id, 1, { contentRef: 'Tekst z wielkimi' }))).rejects.toThrow();
    await expect(s.versions.insert(ver(randomUUID(), 1))).rejects.toThrow();
    await expect(s.versions.insert(ver(d.id, 0))).rejects.toThrow();
  });
  it('potwierdzenia: jedno na (wersja, pracownik), data RRRR-MM-DD, FK', async () => {
    const d = doc('POL-012');
    await s.docs.insert(d);
    const v = ver(d.id, 1);
    await s.versions.insert(v);
    const a: Acknowledgement = { id: randomUUID(), versionId: v.id, employeeRef: randomUUID(), acknowledgedOn: '2026-12-02', createdAt: NOW };
    const ins = await s.acks.insert(a, ['versionId', 'employeeRef']);
    expect(ins.created).toBe(true);
    expect(ins.row.acknowledgedOn).toBe('2026-12-02');
    expect((await s.acks.insert({ ...a, id: randomUUID() }, ['versionId', 'employeeRef'])).created).toBe(false);
    await expect(s.acks.insert({ ...a, id: randomUUID(), versionId: randomUUID(), employeeRef: randomUUID() })).rejects.toThrow();
    expect((await s.acks.list({ versionId: v.id })).length).toBe(1);
  });
  it('REVOKE DELETE: app_rw bez DELETE; potwierdzenia bez UPDATE; wersje UPDATE tylko status/publikacja', async () => {
    for (const t of ['pol_documents', 'pol_versions', 'pol_acknowledgements']) expect(await appRwCanDelete(pool, t)).toBe(false);
    expect(await appRwUpdatableColumns(pool, 'pol_acknowledgements')).toEqual([]);
    expect(await appRwUpdatableColumns(pool, 'pol_documents')).toEqual(['status']);
    expect(await appRwUpdatableColumns(pool, 'pol_versions')).toEqual(['published_at', 'published_by', 'status']);
  });
});
