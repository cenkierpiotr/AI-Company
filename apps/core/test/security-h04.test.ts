import { InMemorySecretStore } from '@acos/crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp, DEFAULT_BODY_LIMIT } from '../src/app.js';
import { ENGINE_SECRET_NAME, InMemoryPhotoStore, PHOTO_WEBHOOK_PATH, registerPhotoWebhook, signBody } from '../src/identity-photo/index.js';

const checks = { postgres: async () => {}, nats: async () => {} };

describe('H-04: limit rozmiaru body', () => {
  it('domyslnie 1 MiB: wieksze body daje 413 w formacie bledu', async () => {
    const app = buildApp({ checks, register: (a) => a.post('/x', async () => ({ ok: true })) });
    const big = JSON.stringify({ a: 'x'.repeat(DEFAULT_BODY_LIMIT + 10) });
    const res = await app.inject({ method: 'POST', url: '/x', headers: { 'content-type': 'application/json' }, payload: big });
    expect(res.statusCode).toBe(413);
    const small = await app.inject({ method: 'POST', url: '/x', headers: { 'content-type': 'application/json' }, payload: '{"a":1}' });
    expect(small.statusCode).toBe(200);
  });
});

describe('H-04: replay webhooka Omniusa', () => {
  it('powtorzony poprawnie podpisany webhook failed nie nadpisuje stanu ready', async () => {
    const secret = 'engine-secret-for-tests-0123456789';
    const secrets = new InMemorySecretStore();
    await secrets.set(ENGINE_SECRET_NAME, Buffer.from(secret));
    const store = new InMemoryPhotoStore();
    await store.create({ jobId: 'job-1234', identityId: '11111111-1111-4111-8111-111111111111' });
    const app = Fastify({ logger: false });
    registerPhotoWebhook(app, { secrets, store });
    const send = (body: string) =>
      app.inject({ method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: body, headers: { 'content-type': 'application/json', 'x-nexus-signature': signBody(secret, body) } });
    const ok = JSON.stringify({ jobId: 'job-1234', status: 'completed', assetRef: 'shared/a.png', assetSha256: 'a'.repeat(64) });
    const other = JSON.stringify({ jobId: 'job-1234', status: 'completed', assetRef: 'shared/evil.png', assetSha256: 'b'.repeat(64) });
    const failed = JSON.stringify({ jobId: 'job-1234', status: 'failed' });
    await send(ok);
    await send(other);
    await send(failed);
    const rec = await store.get('job-1234');
    expect(rec?.status).toBe('ready');
    expect(rec?.assetRef).toBe('shared/a.png');
  });
});
