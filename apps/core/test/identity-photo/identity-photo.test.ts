import { InMemorySecretStore } from '@acos/crypto';
import Fastify from 'fastify';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ENGINE_SECRET_NAME, InMemoryPhotoStore, OmniusClient, PHOTO_WEBHOOK_PATH, registerPhotoWebhook, requestAgentPhoto,
  signBody, verifyNexusSignature, type FetchLike,
} from '../../src/identity-photo/index.js';
import { findBrowserAutomation, scanDirForBrowserAutomation } from '../../src/identity-photo/static-check.js';

const SECRET = 'engine-secret-for-tests-0123456789';
const SHA = 'a'.repeat(64);

async function secrets() {
  const s = new InMemorySecretStore();
  await s.set(ENGINE_SECRET_NAME, Buffer.from(SECRET));
  return s;
}

// Nagranie kontraktu: odpowiedz batch-query i payload webhooka (ksztalt z README browser-engine).
const RECORDED_WEBHOOK = JSON.stringify({ jobId: 'job-1234', status: 'completed', assetRef: 'shared/photos/job-1234.png', assetSha256: SHA });

async function setup() {
  const store = new InMemoryPhotoStore();
  await store.create({ jobId: 'job-1234', identityId: '11111111-1111-4111-8111-111111111111' });
  const app = Fastify({ logger: false });
  registerPhotoWebhook(app, { secrets: await secrets(), store });
  return { app, store };
}

describe('webhook zdjec Omniusa (kontrakt na nagraniu)', () => {
  it('poprawny podpis: zdjecie ready i etykieta AI w odpowiedzi', async () => {
    const { app, store } = await setup();
    const r = await app.inject({
      method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: RECORDED_WEBHOOK,
      headers: { 'content-type': 'application/json', 'x-nexus-signature': signBody(SECRET, RECORDED_WEBHOOK) },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ jobId: 'job-1234', status: 'ready', aiLabel: 'ai_generated' });
    expect((await store.get('job-1234'))?.assetSha256).toBe(SHA);
  });

  it('akceptuje prefiks sha256=', async () => {
    const { app } = await setup();
    const r = await app.inject({
      method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: RECORDED_WEBHOOK,
      headers: { 'content-type': 'application/json', 'x-nexus-signature': `sha256=${signBody(SECRET, RECORDED_WEBHOOK)}` },
    });
    expect(r.statusCode).toBe(200);
  });

  it('niepoprawny, brakujacy lub cudzy podpis: 401 i brak zmiany stanu', async () => {
    const { app, store } = await setup();
    for (const sig of [undefined, 'zzz', signBody('inny-sekret', RECORDED_WEBHOOK), signBody(SECRET, RECORDED_WEBHOOK + ' ')]) {
      const r = await app.inject({
        method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: RECORDED_WEBHOOK,
        headers: { 'content-type': 'application/json', ...(sig ? { 'x-nexus-signature': sig } : {}) },
      });
      expect(r.statusCode).toBe(401);
    }
    expect((await store.get('job-1234'))?.status).toBe('requested');
  });

  it('podpisany webhook failed oznacza zdjecie jako failed; nieznane zadanie 404', async () => {
    const { app, store } = await setup();
    const failed = JSON.stringify({ jobId: 'job-1234', status: 'failed', errorCode: 'quota_exhausted' });
    const r = await app.inject({ method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: failed, headers: { 'content-type': 'application/json', 'x-nexus-signature': signBody(SECRET, failed) } });
    expect(r.statusCode).toBe(200);
    expect((await store.get('job-1234'))?.status).toBe('failed');
    const unknown = JSON.stringify({ jobId: 'job-9999', status: 'failed' });
    const r2 = await app.inject({ method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: unknown, headers: { 'content-type': 'application/json', 'x-nexus-signature': signBody(SECRET, unknown) } });
    expect(r2.statusCode).toBe(404);
  });

  it('verifyNexusSignature odrzuca niepoprawny hex', () => {
    expect(verifyNexusSignature(SECRET, 'x', 'sha256=' + 'g'.repeat(64))).toBe(false);
  });
});

describe('klient Omniusa', () => {
  it('wysyla X-Engine-Secret z SecretStore i adres webhooka, zwraca jobId', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchFake: FetchLike = async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return { ok: true, status: 200, json: async () => ({ jobId: 'job-5555' }) };
    };
    const client = new OmniusClient({ secrets: await secrets(), webhookUrl: 'https://core.test/hook', fetch: fetchFake });
    const store = new InMemoryPhotoStore();
    const r = await requestAgentPhoto({ client, store }, { identityId: 'i1', roleHint: 'Specjalista ds. faktur' });
    expect(r).toEqual({ jobId: 'job-5555', status: 'requested' });
    expect(calls[0]!.url).toBe('http://omnius.internal:3535/api/jobs/batch-query');
    expect(calls[0]!.headers['X-Engine-Secret']).toBe(SECRET);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ provider: 'gemini', webhookUrl: 'https://core.test/hook' });
    expect((await store.get('job-5555'))?.aiLabel).toBe('ai_generated');
  });

  it('awaria Omniusa daje fallback (awatar z etykieta AI) zamiast bledu', async () => {
    const fetchFake: FetchLike = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const client = new OmniusClient({ secrets: await secrets(), webhookUrl: 'https://core.test/hook', fetch: fetchFake });
    const store = new InMemoryPhotoStore();
    const r = await requestAgentPhoto({ client, store }, { identityId: 'i1', roleHint: 'x' });
    expect(r.status).toBe('fallback');
    expect((await store.get(r.jobId))?.aiLabel).toBe('ai_generated');
  });
});

describe('kontrola statyczna: zero Playwright w module zdjec', () => {
  it('wykrywa uzycie Playwright i innych automatyzacji przegladarki', () => {
    expect(findBrowserAutomation("import { chromium } from 'playwright';")).toBe('playwright');
    expect(findBrowserAutomation("require('puppeteer')")).toBe('puppeteer');
    expect(findBrowserAutomation('const x = fetch(url)')).toBeUndefined();
  });

  it('modul apps/core/src/identity-photo jest czysty', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../src/identity-photo');
    expect(scanDirForBrowserAutomation(dir)).toEqual([]);
  });
});
