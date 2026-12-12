import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemorySecretStore } from '@acos/crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  ENGINE_SECRET_NAME, FsPhotoAssetReader, InMemoryPhotoAssetReader, InMemoryPhotoStore, OmniusClient, generateRolePhotos,
  photoServeUrl, planRolePhotos, registerPhotoServe, type FetchLike,
} from '../../src/identity-photo/index.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const SHA = createHash('sha256').update(PNG).digest('hex');
const REF = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const IDENT = '11111111-1111-4111-8111-111111111111';
type Role = 'viewer' | 'approver' | undefined;

async function setup(role: Role, opts: { sha?: string; ready?: boolean } = {}) {
  const store = new InMemoryPhotoStore();
  await store.create({ jobId: 'job-1234', identityId: IDENT, photoRef: REF });
  if (opts.ready !== false) await store.complete('job-1234', { assetRef: 'photos/a.png', assetSha256: opts.sha ?? SHA });
  const assets = new InMemoryPhotoAssetReader();
  assets.set('photos/a.png', PNG);
  const app = Fastify({ logger: false });
  registerPhotoServe(app, {
    store,
    assets,
    authenticate: async () => (role ? ({ id: 'u1', role } as never) : undefined),
  });
  return app;
}

describe('serwowanie zdjecia po photo_ref', () => {
  it('approver dostaje bajty, MIME, ETag i etykiete AI', async () => {
    const app = await setup('approver');
    const res = await app.inject({ method: 'GET', url: photoServeUrl(REF) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-ai-generated']).toBe('ai_generated');
    expect(res.rawPayload.equals(PNG)).toBe(true);
    const again = await app.inject({ method: 'GET', url: photoServeUrl(REF), headers: { 'if-none-match': `"${SHA}"` } });
    expect(again.statusCode).toBe(304);
  });
  it('brak sesji 401, viewer 403', async () => {
    expect((await (await setup(undefined)).inject({ method: 'GET', url: photoServeUrl(REF) })).statusCode).toBe(401);
    expect((await (await setup('viewer')).inject({ method: 'GET', url: photoServeUrl(REF) })).statusCode).toBe(403);
  });
  it('nieznany UUID, zly format i zdjecie niegotowe daja 404', async () => {
    const app = await setup('approver');
    expect((await app.inject({ method: 'GET', url: photoServeUrl('aaaaaaaa-4f89-41d3-9a0c-0305e82c3301') })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: photoServeUrl('nie-uuid') })).statusCode).toBe(404);
    expect((await (await setup('approver', { ready: false })).inject({ method: 'GET', url: photoServeUrl(REF) })).statusCode).toBe(404);
  });
  it('niezgodny hash zasobu nie jest serwowany', async () => {
    const app = await setup('approver', { sha: 'b'.repeat(64) });
    expect((await app.inject({ method: 'GET', url: photoServeUrl(REF) })).statusCode).toBe(404);
  });
});

describe('FsPhotoAssetReader', () => {
  it('czyta z korzenia, odrzuca traversal i sciezki absolutne', async () => {
    const root = mkdtempSync(join(tmpdir(), 'photos-'));
    mkdirSync(join(root, 'p'));
    writeFileSync(join(root, 'p', 'a.png'), PNG);
    writeFileSync(join(root, '..', 'outside-photo-test.png'), PNG);
    const r = new FsPhotoAssetReader(root);
    expect((await r.read('p/a.png'))?.equals(PNG)).toBe(true);
    expect(await r.read('../outside-photo-test.png')).toBeUndefined();
    expect(await r.read('/etc/passwd')).toBeUndefined();
    expect(await r.read('p/../../outside-photo-test.png')).toBeUndefined();
    expect(await r.read('nie-ma.png')).toBeUndefined();
  });
});

describe('generowanie zdjec dla rol (fake Omnius)', () => {
  it('plan z agents/**/*.yaml i zlecenie tylko dla rol z identity', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-'));
    mkdirSync(join(dir, 'hr'));
    writeFileSync(join(dir, 'hr', 'rec.yaml'), 'name: hr-recruiter\nrole: Ocena kandydatow; rekomendacja\n');
    writeFileSync(join(dir, 'hr', 'bez.yaml'), 'foo: 1\n');
    const plans = planRolePhotos(dir);
    expect(plans.map((p) => p.name)).toEqual(['hr-recruiter']);
    expect(plans[0]?.roleHint).toBe('Ocena kandydatow');
    const secrets = new InMemorySecretStore();
    await secrets.set(ENGINE_SECRET_NAME, Buffer.from('engine-secret-for-tests-0123456789'));
    const seen: string[] = [];
    const fetch: FetchLike = async (url) => {
      seen.push(url);
      return { ok: true, status: 200, json: async () => ({ jobId: 'job-abcd' }) };
    };
    const client = new OmniusClient({ secrets, webhookUrl: 'https://x/hook', fetch });
    const store = new InMemoryPhotoStore();
    const res = await generateRolePhotos({ client, store }, plans, { 'hr-recruiter': IDENT });
    expect(res).toEqual([{ name: 'hr-recruiter', jobId: 'job-abcd', status: 'requested' }]);
    expect(seen[0]).toContain('/api/jobs/batch-query');
    const skipped = await generateRolePhotos({ client, store }, plans, {});
    expect(skipped[0]?.status).toBe('skipped_no_identity');
  });
});
