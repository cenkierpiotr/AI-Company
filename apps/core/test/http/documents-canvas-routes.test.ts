import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryCanvasStore } from '../../src/canvas/canvas.js';
import { registerCanvasRoutes } from '../../src/canvas/routes.js';
import { PgCanvasStore } from '../../src/canvas/pg-canvas.js';
import { PiiVaultCanvasContent, type CanvasVault } from '../../src/canvas/vault-content.js';
import { registerDocumentRoutes } from '../../src/documents/routes.js';
import { FakeCanvasPool } from '../canvas/fake-canvas-pool.js';
import { createDraft, makeService } from '../documents/fixtures.js';

type Role = 'viewer' | 'approver' | 'compliance' | 'admin';
const ME = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad' };
const clock = { now: () => new Date('2026-12-01T10:00:00Z') };

async function buildDocs(role: Role | undefined) {
  const { svc, repo } = makeService();
  const doc = await createDraft(svc);
  const app = Fastify();
  registerDocumentRoutes(app, { repo, authenticate: async () => (role ? { ...ME, role } : undefined) });
  return { app, doc };
}

describe('GET /api/v1/documents', () => {
  it('401 bez sesji, 403 dla viewer, 200 dla approver', async () => {
    expect((await (await buildDocs(undefined)).app.inject({ method: 'GET', url: '/api/v1/documents' })).statusCode).toBe(401);
    expect((await (await buildDocs('viewer')).app.inject({ method: 'GET', url: '/api/v1/documents' })).statusCode).toBe(403);
    expect((await (await buildDocs('approver')).app.inject({ method: 'GET', url: '/api/v1/documents' })).statusCode).toBe(200);
  });
  it('zwraca DocumentListed (snake_case) i filtruje po statusie', async () => {
    const { app, doc } = await buildDocs('admin');
    const r = await app.inject({ method: 'GET', url: '/api/v1/documents' });
    expect(r.json().documents).toEqual([
      {
        id: doc.id, number: doc.number, doc_type: 'POL', title: 'Polityka bezpieczenstwa', classification: 'internal',
        status: 'draft', retention_class: 'ret-5y', created_at: '2026-12-01T10:00:00.000Z',
      },
    ]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/documents?status=approved' })).json().documents).toEqual([]);
  });
  it('400 dla nieznanego statusu', async () => {
    const { app } = await buildDocs('admin');
    expect((await app.inject({ method: 'GET', url: '/api/v1/documents?status=zly' })).statusCode).toBe(400);
  });
});

describe('GET /api/v1/documents/:id', () => {
  it('zwraca dokument z wersjami i krokami akceptacji w ksztalcie klienta', async () => {
    const { app, doc } = await buildDocs('compliance');
    const r = await app.inject({ method: 'GET', url: `/api/v1/documents/${doc.id}` });
    expect(r.statusCode).toBe(200);
    const b = r.json();
    expect(b.id).toBe(doc.id);
    expect(b.versions).toHaveLength(1);
    expect(b.versions[0]).toMatchObject({ version_num: 1, signed_by_person_id: null, meta: { file_path: 'docs/pol-1.pdf' } });
    expect(b.steps.map((s: { step_no: number; required_role: string; status: string }) => [s.step_no, s.required_role, s.status])).toEqual([
      [1, 'reviewer', 'pending'],
      [2, 'ceo', 'pending'],
    ]);
  });
  it('404 dla nieznanego, 400 dla zlego uuid, 401 bez sesji', async () => {
    const { app } = await buildDocs('admin');
    expect((await app.inject({ method: 'GET', url: '/api/v1/documents/10000000-0000-4000-8000-0000000000ff' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/documents/nie-uuid' })).statusCode).toBe(400);
    const anon = await buildDocs(undefined);
    expect((await anon.app.inject({ method: 'GET', url: `/api/v1/documents/${anon.doc.id}` })).statusCode).toBe(401);
  });
});

class FakeVault implements CanvasVault {
  private readonly rows = new Map<string, string>();
  private n = 0;
  async write(_s: string, _f: string, value: string) {
    const id = `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`;
    this.rows.set(id, value);
    return { id };
  }
  async read(id: string) {
    const v = this.rows.get(id);
    if (v === undefined) throw new Error('KEY_NOT_FOUND');
    return v;
  }
}

function buildCanvas(store: InMemoryCanvasStore | PgCanvasStore, role: Role | undefined) {
  const app = Fastify();
  registerCanvasRoutes(app, { store, authenticate: async () => (role ? { ...ME, role } : undefined) });
  return app;
}

describe('GET /api/v1/canvas/:id', () => {
  it('zwraca CanvasDocView (camelCase, lockExpiresAt ISO) z magazynu w pamieci', async () => {
    const store = new InMemoryCanvasStore(clock, 60_000);
    store.create('c1', { tytul: 'Plan' });
    store.acquireLock('c1', 'agent-1');
    const r = await buildCanvas(store, 'admin').inject({ method: 'GET', url: '/api/v1/canvas/c1' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: 'c1', version: 1, fields: { tytul: 'Plan' }, lockedBy: 'agent-1', lockExpiresAt: '2026-12-01T10:01:00.000Z' });
  });
  it('czyta tresc z pii_vault przez PiiVaultCanvasContent (PgCanvasStore)', async () => {
    const store = new PgCanvasStore(new FakeCanvasPool(), new PiiVaultCanvasContent(new FakeVault()), clock);
    await store.create('c2', { a: 'Jan Kowalski' });
    const r = await buildCanvas(store, 'approver').inject({ method: 'GET', url: '/api/v1/canvas/c2' });
    expect(r.json()).toEqual({ id: 'c2', version: 1, fields: { a: 'Jan Kowalski' }, lockedBy: null, lockExpiresAt: null });
  });
  it('404 nieznany, 400 zly id, 401 bez sesji, 403 viewer', async () => {
    const store = new InMemoryCanvasStore(clock);
    expect((await buildCanvas(store, 'admin').inject({ method: 'GET', url: '/api/v1/canvas/brak' })).statusCode).toBe(404);
    expect((await buildCanvas(store, 'admin').inject({ method: 'GET', url: '/api/v1/canvas/a%20b' })).statusCode).toBe(400);
    expect((await buildCanvas(store, undefined).inject({ method: 'GET', url: '/api/v1/canvas/x' })).statusCode).toBe(401);
    expect((await buildCanvas(store, 'viewer').inject({ method: 'GET', url: '/api/v1/canvas/x' })).statusCode).toBe(403);
  });
});

describe('PUT /api/v1/canvas/:id', () => {
  const put = (app: ReturnType<typeof buildCanvas>, id: string, body: unknown) =>
    app.inject({ method: 'PUT', url: `/api/v1/canvas/${id}`, payload: body as object });

  it('200: zapisuje pola, podbija wersje (InMemory)', async () => {
    const store = new InMemoryCanvasStore(clock);
    store.create('c1', { a: 'x' });
    const r = await put(buildCanvas(store, 'approver'), 'c1', { base_version: 1, fields: { a: 'y', b: 'z' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ id: 'c1', version: 2, fields: { a: 'y', b: 'z' }, lockedBy: null, lockExpiresAt: null });
  });
  it('200: tresc trafia do pii_vault (PgCanvasStore + PiiVaultCanvasContent)', async () => {
    const store = new PgCanvasStore(new FakeCanvasPool(), new PiiVaultCanvasContent(new FakeVault()), clock);
    await store.create('c2', { a: 'Jan' });
    const r = await put(buildCanvas(store, 'admin'), 'c2', { base_version: 1, fields: { a: 'Anna' } });
    expect(r.statusCode).toBe(200);
    expect((await store.get('c2')).fields).toEqual({ a: 'Anna' });
    expect(r.json().version).toBe(2);
  });
  it('409: zla wersja bazowa zwraca current_version i diff pol', async () => {
    const store = new InMemoryCanvasStore(clock);
    store.create('c3', { a: 'x' });
    store.edit('c3', { baseVersion: 1, editor: 'ktos', fields: { a: 'inne' } });
    const r = await put(buildCanvas(store, 'admin'), 'c3', { base_version: 1, fields: { a: 'moje' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toMatchObject({ code: 'CONFLICT', current_version: 2, diff: [{ field: 'a', current: 'inne', attempted: 'moje' }] });
  });
  it('423: blokada innego edytora zwraca locked_by, wlasna blokada nie przeszkadza', async () => {
    const store = new InMemoryCanvasStore(clock, 60_000);
    store.create('c4', { a: 'x' });
    store.acquireLock('c4', 'agent-1');
    const r = await put(buildCanvas(store, 'admin'), 'c4', { base_version: 1, fields: { a: 'y' } });
    expect(r.statusCode).toBe(423);
    expect(r.json()).toMatchObject({ locked_by: 'agent-1' });
    store.releaseLock('c4', 'agent-1');
    store.acquireLock('c4', ME.id);
    expect((await put(buildCanvas(store, 'admin'), 'c4', { base_version: 1, fields: { a: 'y' } })).statusCode).toBe(200);
  });
  it('401 bez sesji, 403 viewer (bez zmian w dokumencie), 404 nieznany', async () => {
    const store = new InMemoryCanvasStore(clock);
    store.create('c5', { a: 'x' });
    const body = { base_version: 1, fields: { a: 'y' } };
    expect((await put(buildCanvas(store, undefined), 'c5', body)).statusCode).toBe(401);
    expect((await put(buildCanvas(store, 'viewer'), 'c5', body)).statusCode).toBe(403);
    expect(store.get('c5').version).toBe(1);
    expect((await put(buildCanvas(store, 'admin'), 'brak', body)).statusCode).toBe(404);
  });
  it('400: zly id, brak/zly base_version, puste lub nie-tekstowe pola, nieznany klucz', async () => {
    const app = buildCanvas(new InMemoryCanvasStore(clock), 'admin');
    expect((await put(app, 'a%20b', { base_version: 1, fields: { a: 'x' } })).statusCode).toBe(400);
    for (const bad of [{ fields: { a: 'x' } }, { base_version: 0, fields: { a: 'x' } }, { base_version: 1, fields: {} }, { base_version: 1, fields: { a: 5 } }, { base_version: 1, fields: { a: 'x' }, extra: 1 }]) {
      expect((await put(app, 'c1', bad)).statusCode).toBe(400);
    }
  });
});
