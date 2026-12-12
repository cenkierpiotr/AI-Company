import { Readable } from 'node:stream';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemorySecretStore, InMemorySubjectKeyRepo, SubjectKeys } from '@acos/crypto';
import type { MinioSdkLike } from '@acos/storage';
import { createDocumentBlobAdapter, createDocumentBlobStore } from '../../src/documents/blob-factory.js';

const NOW = () => new Date('2026-12-01T10:00:00Z');
const ENV = { MINIO_ENDPOINT: 'minio:9000', MINIO_ACCESS_KEY: 'a', MINIO_SECRET_KEY: 's', MINIO_BUCKET: 'b' };
const pdf = new TextEncoder().encode('%PDF-1.4 test');

function logs() {
  const warn: string[] = [];
  const error: string[] = [];
  return { warn, error, logger: { warn: (m: string) => void warn.push(m), error: (m: string) => void error.push(m) } };
}

function fakeSdk(): MinioSdkLike & { objs: Map<string, { data: Buffer; meta: Record<string, string> }> } {
  const objs = new Map<string, { data: Buffer; meta: Record<string, string> }>();
  const nf = () => Object.assign(new Error('x'), { code: 'NotFound' });
  return {
    objs,
    putObject: async (b, k, data, _s, meta) => void objs.set(`${b}/${k}`, { data, meta }),
    getObject: async (b, k) => { const o = objs.get(`${b}/${k}`); if (!o) throw nf(); return Readable.from([o.data]); },
    statObject: async (b, k) => {
      const o = objs.get(`${b}/${k}`); if (!o) throw nf();
      return { size: o.data.length, metaData: Object.fromEntries(Object.entries(o.meta).map(([a, v]) => [`X-Amz-Meta-${a}`, v])) };
    },
    copyObject: async () => undefined,
    removeObject: async (b, k) => void objs.delete(`${b}/${k}`),
    listObjectsV2: async function* () { /* puste */ },
    bucketExists: async () => false,
    makeBucket: async () => undefined,
  };
}

async function keys() {
  const secrets = new InMemorySecretStore();
  await secrets.set('kek-1', randomBytes(32));
  const noop = () => undefined;
  return new SubjectKeys({ secrets, repo: new InMemorySubjectKeyRepo(), shredLog: { record: async () => undefined }, logger: { debug: noop, info: noop, warn: noop, error: noop }, now: NOW });
}

describe('createDocumentBlobStore', () => {
  it('bez MINIO_ENDPOINT: pamiec procesu i ostrzezenie', () => {
    const l = logs();
    const r = createDocumentBlobStore({ env: {}, now: NOW, logger: l.logger });
    expect(r).toMatchObject({ backend: 'memory', encrypted: false });
    expect(l.warn).toHaveLength(1);
  });

  it('niekompletne MINIO_*: pamiec procesu z ostrzezeniem', () => {
    const l = logs();
    const r = createDocumentBlobStore({ env: { MINIO_ENDPOINT: 'minio:9000' }, now: NOW, logger: l.logger });
    expect(r.backend).toBe('memory');
    expect(l.warn).toHaveLength(1);
  });

  it('z kompletem MINIO_*: MinIO, tworzy kosz, bez ostrzezenia', async () => {
    const l = logs();
    const sdk = fakeSdk();
    let made = 0;
    sdk.makeBucket = async () => void made++;
    const r = createDocumentBlobStore({ env: ENV, now: NOW, logger: l.logger, makeSdk: () => sdk });
    expect(r.backend).toBe('minio');
    expect(l.warn).toHaveLength(0);
    await r.store.put('k', Buffer.from('x'), {});
    expect(sdk.objs.has('b/k')).toBe(true);
    await new Promise((res) => setImmediate(res));
    expect(made).toBe(1);
  });

  it('blad kosza MinIO jest logowany, nie rzucany', async () => {
    const l = logs();
    const sdk = fakeSdk();
    sdk.bucketExists = async () => { throw new Error('siec'); };
    createDocumentBlobStore({ env: ENV, now: NOW, logger: l.logger, makeSdk: () => sdk });
    await new Promise((res) => setImmediate(res));
    expect(l.error[0]).toContain('siec');
  });
});

describe('createDocumentBlobAdapter', () => {
  it('z kluczami: szyfruje w MinIO, a adapter zapisuje i czyta jawny PDF', async () => {
    const sdk = fakeSdk();
    const adapter = createDocumentBlobAdapter({ env: ENV, now: NOW, logger: logs().logger, makeSdk: () => sdk, keys: await keys() });
    await adapter.put('letters/a.pdf', pdf);
    expect(sdk.objs.get('b/letters/a.pdf')?.data.includes(Buffer.from('%PDF'))).toBe(false);
    expect(Buffer.from(await adapter.get('letters/a.pdf')).toString()).toBe('%PDF-1.4 test');
    await expect(adapter.put('letters/a.pdf', pdf)).resolves.toBeUndefined();
  });

  it('bez kluczy: zapis jawny', async () => {
    const sdk = fakeSdk();
    const adapter = createDocumentBlobAdapter({ env: ENV, now: NOW, logger: logs().logger, makeSdk: () => sdk });
    await adapter.put('letters/a.pdf', pdf);
    expect(sdk.objs.get('b/letters/a.pdf')?.data.toString()).toBe('%PDF-1.4 test');
  });
});

describe('createDocumentBlobStore: tryb trwaly bez MinIO (audyt P1-4)', () => {
  it('odmawia startu gdy magazyny trwale sa wlaczone, a MINIO_ENDPOINT brak', () => {
    const l = logs();
    for (const env of [{ ACOS_PERSISTENT_STORES: '1' }, { NODE_ENV: 'production' }]) {
      expect(() => createDocumentBlobStore({ env, now: NOW, logger: l.logger })).toThrow(/MINIO/);
    }
  });

  it('jawny opt-out ACOS_ALLOW_MEMORY_BLOBS=1 dopuszcza pamiec z ostrzezeniem', () => {
    const l = logs();
    const r = createDocumentBlobStore({ env: { ACOS_PERSISTENT_STORES: '1', ACOS_ALLOW_MEMORY_BLOBS: '1' }, now: NOW, logger: l.logger });
    expect(r.backend).toBe('memory');
    expect(l.warn.length).toBeGreaterThan(0);
  });

  it('w dev (bez trybu trwalego) pamiec dziala jak dotad', () => {
    expect(createDocumentBlobStore({ env: {}, now: NOW, logger: logs().logger }).backend).toBe('memory');
  });

  it('z MinIO tryb trwaly dziala', () => {
    const r = createDocumentBlobStore({ env: { ...ENV, ACOS_PERSISTENT_STORES: '1' }, now: NOW, logger: logs().logger, makeSdk: () => fakeSdk() });
    expect(r.backend).toBe('minio');
  });
});

