// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgPhotoStore } from '../../src/identity-photo/index.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgPhotoStore;
const identityId = randomUUID();
const SHA = 'a'.repeat(64);

beforeAll(async () => {
  db = await createTestDb('h2-pg-photo-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgPhotoStore(pool);
  // Tozsamosc agenta ma lancuch FK (profil, podmiot danych, PII vault); store zdjec go nie dotyka,
  // wiec na czas wstawienia wiersza wylaczamy FK dla tej jednej sesji (rola replica, test DB).
  const c = await pool.connect();
  try {
    await c.query('SET session_replication_role = replica');
    await c.query(
      `INSERT INTO agent_identities (id, agent_id, subject_id, first_name_ref, last_name_ref, email_ref)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [identityId, randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()],
    );
  } finally {
    await c.query('SET session_replication_role = DEFAULT');
    c.release();
  }
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgPhotoStore (Postgres)', () => {
  it('create + get: status requested i etykieta AI', async () => {
    await store.create({ jobId: 'job-0001', identityId });
    expect(await store.get('job-0001')).toEqual({ photoRef: expect.stringMatching(/^[0-9a-f-]{36}$/), jobId: 'job-0001', identityId, status: 'requested', aiLabel: 'ai_generated' });
    expect(await store.get('nie-ma-takiego')).toBeUndefined();
  });
  it('create jest idempotentne (drugi raz nie nadpisuje)', async () => {
    await store.create({ jobId: 'job-0002', identityId });
    await store.complete('job-0002', { assetRef: 'a/b.png', assetSha256: SHA });
    await store.create({ jobId: 'job-0002', identityId });
    expect((await store.get('job-0002'))?.status).toBe('ready');
  });
  it('complete: requested -> ready tylko raz, zapisuje asset i completed_at', async () => {
    await store.create({ jobId: 'job-0003', identityId });
    expect(await store.complete('job-0003', { assetRef: 'x/y.png', assetSha256: SHA })).toBe(true);
    expect(await store.complete('job-0003', { assetRef: 'x/z.png', assetSha256: SHA })).toBe(false);
    expect(await store.get('job-0003')).toMatchObject({ status: 'ready', assetRef: 'x/y.png', assetSha256: SHA });
    const done = (await pool.query(`SELECT completed_at FROM agent_photos WHERE omnius_job_id = 'job-0003'`)).rows[0];
    expect(done.completed_at).not.toBeNull();
  });
  it('fail: requested -> failed, nie zmienia gotowego ani nieznanego', async () => {
    await store.create({ jobId: 'job-0004', identityId });
    expect(await store.fail('job-0004', 'omnius_timeout')).toBe(true);
    expect(await store.get('job-0004')).toMatchObject({ status: 'failed', failureCode: 'omnius_timeout' });
    expect(await store.fail('job-0003', 'x_err')).toBe(false);
    expect(await store.complete('job-0004', { assetRef: 'a', assetSha256: SHA })).toBe(false);
    expect(await store.fail('brak-joba', 'x_err')).toBe(false);
  });
  it('create ze statusem fallback', async () => {
    await store.create({ jobId: 'job-0005', identityId, status: 'fallback' });
    expect((await store.get('job-0005'))?.status).toBe('fallback');
  });
});
