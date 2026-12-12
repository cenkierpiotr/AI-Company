import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { BlobStoreAdapter } from '../../src/documents/blob-adapter.js';
import { registerDocumentRoutes } from '../../src/documents/routes.js';
import { LetterGenerator } from '../../src/letters/generator.js';
import { CEO, OWNER, PDF, REVIEWER, approvedDoc, sha256 } from '../documents/sign-fixtures.js';
import { createHash } from 'node:crypto';

type Role = 'viewer' | 'approver' | 'compliance' | 'admin';

class FakeStore {
  rows = new Map<string, { bytes: Buffer; sha256: string }>();
  async put(key: string, bytes: Buffer): Promise<void> {
    if (this.rows.has(key)) throw Object.assign(new Error('x'), { code: 'ALREADY_EXISTS' });
    this.rows.set(key, { bytes, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  async get(key: string): Promise<Buffer> {
    const r = this.rows.get(key);
    if (!r) throw new Error('brak');
    return r.bytes;
  }
  async head(key: string) {
    const r = this.rows.get(key);
    return r ? { sha256: r.sha256, size: r.bytes.length } : undefined;
  }
}

async function build(role: Role | undefined, who = CEO) {
  const f = await approvedDoc();
  const store = new FakeStore();
  const blobs = new BlobStoreAdapter(store);
  // wersja dokumentu wskazuje letters/x.pdf: wkladamy tam PDF testowy
  await blobs.put('letters/x.pdf', PDF);
  const clock = { now: () => new Date('2026-12-01T12:00:00Z'), nowMs: () => 0 };
  const app = Fastify();
  registerDocumentRoutes(app, {
    repo: f.repo,
    authenticate: async () => undefined,
    write: {
      signer: f.signer,
      letters: new LetterGenerator({ svc: f.svc, blobs, clock }),
      blobs,
      authenticate: async () => (role ? { id: who, role } : undefined),
    },
  });
  return { ...f, app, store };
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');

describe('POST /api/v1/documents/:id/sign', () => {
  it('401 bez sesji, 403 dla viewer i compliance', async () => {
    for (const [role, code] of [[undefined, 401], ['viewer', 403], ['compliance', 403]] as const) {
      const { app, doc } = await build(role);
      expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: {} })).statusCode).toBe(code);
    }
  });

  it('podpisuje PDF z bloba wersji (bez body) i zapisuje blob podpisu', async () => {
    const { app, doc, blobs } = await build('approver');
    const r = await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: {} });
    expect(r.statusCode).toBe(200);
    expect(r.json().sha256).toBe(sha256(PDF));
    expect(r.json().version.signed_by_person_id).toBe(CEO);
    expect([...blobs.map.keys()].some((k) => k.startsWith('signatures/'))).toBe(true);
  });

  it('podpisuje PDF z body base64; zly skrot daje 409; ponowny podpis 409', async () => {
    const { app, doc } = await build('admin');
    const bad = await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { pdf_base64: b64(new TextEncoder().encode('inny')) } });
    expect(bad.statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { pdf_base64: b64(PDF) } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { pdf_base64: b64(PDF) } })).statusCode).toBe(409);
  });

  it('osoba, ktora nie zatwierdzila kroku Accountable, dostaje 403', async () => {
    const { app, doc } = await build('approver', REVIEWER);
    expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: {} })).statusCode).toBe(403);
  });

  it('400 dla niepoprawnego id, nieznanych pol i base64; 404 dla nieznanego dokumentu', async () => {
    const { app, doc } = await build('admin');
    expect((await app.inject({ method: 'POST', url: '/api/v1/documents/nie-uuid/sign', payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { x: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { pdf_base64: '***' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/documents/99999999-0000-4000-8000-000000000000/sign', payload: {} })).statusCode).toBe(404);
  });
});

describe('POST /api/v1/documents/:id/external-signature', () => {
  const container = (hash: string) =>
    new TextEncoder().encode(`<ds:DigestValue>${Buffer.from(hash, 'hex').toString('base64')}</ds:DigestValue>`);

  it('doczepia kontener zwiazany ze skrotem wersji', async () => {
    const { app, doc, repo } = await build('approver');
    const v = (await repo.listVersions(doc.id))[0]!;
    const r = await app.inject({
      method: 'POST', url: `/api/v1/documents/${doc.id}/external-signature`,
      payload: { version_id: v.id, format: 'xades', container_base64: b64(container(sha256(PDF))) },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().blob_key).toBe(`signatures/${doc.id}/${v.id}.xades`);
  });

  it('403 dla viewer, 400 dla zlego formatu, 400 dla kontenera o obcym skrocie jako VALIDATION_FAILED', async () => {
    const viewer = await build('viewer');
    expect((await viewer.app.inject({ method: 'POST', url: `/api/v1/documents/${viewer.doc.id}/external-signature`, payload: {} })).statusCode).toBe(403);
    const { app, doc, repo } = await build('admin');
    const v = (await repo.listVersions(doc.id))[0]!;
    const url = `/api/v1/documents/${doc.id}/external-signature`;
    expect((await app.inject({ method: 'POST', url, payload: { version_id: v.id, format: 'cades', container_base64: 'QQ==' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url, payload: { version_id: v.id, format: 'pades', container_base64: b64(container('c'.repeat(64))) } })).statusCode).toBe(400);
  });
});

describe('POST /api/v1/letters', () => {
  const body = {
    template: 'Szanowni Panstwo, {{imie}}.', vars: { imie: 'Anna' }, title: 'Pismo testowe', doc_type: 'LET', org_unit_id: null,
    retention_class: 'ret-5y',
    steps: [{ step_no: 1, required_role: 'reviewer', is_accountable: false }, { step_no: 2, required_role: 'ceo', is_accountable: true }],
  };

  it('generuje pismo, zapisuje PDF w blobie i zwraca 201', async () => {
    const { app, store } = await build('approver', OWNER);
    const r = await app.inject({ method: 'POST', url: '/api/v1/letters', payload: body });
    expect(r.statusCode).toBe(201);
    const j = r.json();
    expect(j.document.status).toBe('draft');
    expect(j.blob_key).toBe(`letters/${j.sha256}.pdf`);
    expect(store.rows.has(j.blob_key)).toBe(true);
    expect(j.pdf).toBeUndefined();
  });

  it('401/403 i walidacja Zod (400)', async () => {
    expect((await (await build(undefined)).app.inject({ method: 'POST', url: '/api/v1/letters', payload: body })).statusCode).toBe(401);
    expect((await (await build('viewer')).app.inject({ method: 'POST', url: '/api/v1/letters', payload: body })).statusCode).toBe(403);
    const { app } = await build('admin', OWNER);
    expect((await app.inject({ method: 'POST', url: '/api/v1/letters', payload: { ...body, steps: [] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/letters', payload: { ...body, extra: 1 } })).statusCode).toBe(400);
  });
});

describe('limity rozmiaru body', () => {
  it('pdf_base64 powyzej limitu daje 400 (walidacja), a nie 500', async () => {
    const { app, doc } = await build('approver');
    const big = 'A'.repeat(14_000_004);
    const r = await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, payload: { pdf_base64: big } });
    expect(r.statusCode).toBe(400);
  });
  it('body wiekszy niz bodyLimit trasy daje 413', async () => {
    const { app, doc } = await build('approver');
    const huge = JSON.stringify({ pdf_base64: 'A'.repeat(16 * 1024 * 1024) });
    const r = await app.inject({ method: 'POST', url: `/api/v1/documents/${doc.id}/sign`, headers: { 'content-type': 'application/json' }, payload: huge });
    expect(r.statusCode).toBe(413);
  });
});
