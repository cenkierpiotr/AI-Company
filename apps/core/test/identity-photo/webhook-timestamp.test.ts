import { InMemorySecretStore } from '@acos/crypto';
import type { Clock } from '@acos/contracts';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { ENGINE_SECRET_NAME, InMemoryPhotoStore, PHOTO_WEBHOOK_PATH, registerPhotoWebhook, signBody, signBodyWithTimestamp } from '../../src/identity-photo/index.js';

const secret = 'engine-secret-for-tests-0123456789';
const NOW_MS = 1_800_000_000_000;
const clock: Clock = { nowMs: () => NOW_MS, now: () => ({ getTime: () => NOW_MS }) as unknown as Date };
const ts = (offsetSec: number) => String(NOW_MS / 1000 + offsetSec);
const body = JSON.stringify({ jobId: 'job-1234', status: 'completed', assetRef: 'shared/a.png', assetSha256: 'a'.repeat(64) });

async function setup(requireTimestamp: boolean) {
  const secrets = new InMemorySecretStore();
  await secrets.set(ENGINE_SECRET_NAME, Buffer.from(secret));
  const store = new InMemoryPhotoStore();
  await store.create({ jobId: 'job-1234', identityId: '11111111-1111-4111-8111-111111111111' });
  const app = Fastify({ logger: false });
  registerPhotoWebhook(app, { secrets, store, clock, requireTimestamp });
  const send = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: body, headers: { 'content-type': 'application/json', ...headers } });
  return { send, store };
}

describe('I-04: znacznik czasu w podpisie webhooka Omniusa', () => {
  it('poprawny timestamp.body przechodzi', async () => {
    const { send } = await setup(false);
    const t = ts(0);
    const res = await send({ 'x-nexus-signature': signBodyWithTimestamp(secret, t, body), 'x-nexus-timestamp': t });
    expect(res.statusCode).toBe(200);
  });

  it('nieaktualny timestamp (poza 300 s) jest odrzucony, na granicy przechodzi', async () => {
    const { send, store } = await setup(false);
    const old = ts(-301);
    const res = await send({ 'x-nexus-signature': signBodyWithTimestamp(secret, old, body), 'x-nexus-timestamp': old });
    expect(res.statusCode).toBe(401);
    expect((await store.get('job-1234'))?.status).not.toBe('ready');
    const edge = ts(-300);
    const ok = await send({ 'x-nexus-signature': signBodyWithTimestamp(secret, edge, body), 'x-nexus-timestamp': edge });
    expect(ok.statusCode).toBe(200);
  });

  it('replay ze zmienionym timestampem (stary podpis) jest odrzucony', async () => {
    const { send } = await setup(false);
    const sig = signBodyWithTimestamp(secret, ts(-10), body);
    const res = await send({ 'x-nexus-signature': sig, 'x-nexus-timestamp': ts(0) });
    expect(res.statusCode).toBe(401);
  });

  it('niepoprawny format timestampu odrzucony; brak downgrade do starego podpisu', async () => {
    const { send } = await setup(false);
    expect((await send({ 'x-nexus-signature': signBody(secret, body), 'x-nexus-timestamp': 'abc' })).statusCode).toBe(401);
    expect((await send({ 'x-nexus-signature': signBody(secret, body), 'x-nexus-timestamp': ts(0) })).statusCode).toBe(401);
  });

  it('flaga przejsciowa: stary format przyjety gdy wylaczona, odrzucony gdy wymagana', async () => {
    const legacy = { 'x-nexus-signature': signBody(secret, body) };
    expect((await (await setup(false)).send(legacy)).statusCode).toBe(200);
    expect((await (await setup(true)).send(legacy)).statusCode).toBe(401);
    const t = ts(0);
    expect((await (await setup(true)).send({ 'x-nexus-signature': signBodyWithTimestamp(secret, t, body), 'x-nexus-timestamp': t })).statusCode).toBe(200);
  });
});
