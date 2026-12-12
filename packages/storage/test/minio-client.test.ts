import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MemoryBlobStore } from '../src/memory-adapter.js';
import { MinioBlobStore, MinioObjectClient, createBlobStoreFromEnv, createMinioObjectClient, type MinioSdkLike } from '../src/minio-adapter.js';

const NOW = () => new Date('2026-12-01T10:00:00Z');

class FakeSdk implements MinioSdkLike {
  readonly objs = new Map<string, { data: Buffer; meta: Record<string, string> }>();
  buckets = new Set<string>();
  copies: unknown[] = [];
  async putObject(b: string, k: string, data: Buffer, _s: number, meta: Record<string, string>) { this.objs.set(`${b}/${k}`, { data, meta }); }
  async getObject(b: string, k: string) {
    const o = this.objs.get(`${b}/${k}`);
    if (!o) throw Object.assign(new Error('x'), { code: 'NoSuchKey' });
    return Readable.from([o.data.subarray(0, 2), o.data.subarray(2)]);
  }
  async statObject(b: string, k: string) {
    const o = this.objs.get(`${b}/${k}`);
    if (!o) throw Object.assign(new Error('x'), { code: 'NotFound' });
    return { size: o.data.length, metaData: Object.fromEntries(Object.entries(o.meta).map(([a, v]) => [`X-Amz-Meta-${a}`, v])) };
  }
  async copyObject(src: unknown, dst: unknown) { this.copies.push([src, dst]); }
  async removeObject(b: string, k: string) { this.objs.delete(`${b}/${k}`); }
  async *listObjectsV2(b: string, prefix: string) {
    for (const k of this.objs.keys()) if (k.startsWith(`${b}/${prefix}`)) yield { name: k.slice(b.length + 1) };
  }
  async bucketExists(b: string) { return this.buckets.has(b); }
  async makeBucket(b: string) { this.buckets.add(b); }
}

describe('MinioObjectClient', () => {
  it('put/get/stat/list/remove na atrapie SDK', async () => {
    const sdk = new FakeSdk();
    const c = new MinioObjectClient(sdk, 'bkt');
    await c.putObject('a/1', Buffer.from('abcdef'), { 'acos-sha256': 'h' });
    expect((await c.getObject('a/1'))?.toString()).toBe('abcdef');
    expect(await c.getObject('brak')).toBeUndefined();
    expect(await c.statObject('a/1')).toEqual({ size: 6, metadata: { 'acos-sha256': 'h' } });
    expect(await c.statObject('brak')).toBeUndefined();
    expect(await c.listKeys('a/')).toEqual(['a/1']);
    await c.removeObject('a/1');
    expect(await c.listKeys('')).toEqual([]);
  });

  it('replaceMetadata robi copy-object z REPLACE, ensureBucket tworzy kosz raz', async () => {
    const sdk = new FakeSdk();
    const c = new MinioObjectClient(sdk, 'bkt');
    await c.replaceMetadata('k', { 'acos-legal-hold': 'true' });
    expect(sdk.copies).toHaveLength(1);
    await c.ensureBucket();
    await c.ensureBucket();
    expect([...sdk.buckets]).toEqual(['bkt']);
  });

  it('MinioBlobStore nad klientem odrzuca nadpisanie i zapisuje skrot', async () => {
    const store = new MinioBlobStore(new MinioObjectClient(new FakeSdk(), 'b'), NOW);
    await store.put('k', Buffer.from('x'), {});
    expect((await store.head('k'))?.sha256).toHaveLength(64);
    await expect(store.put('k', Buffer.from('y'), {})).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });
});

describe('createBlobStoreFromEnv', () => {
  it('bez kompletu zmiennych zwraca MemoryBlobStore', () => {
    expect(createBlobStoreFromEnv({}, NOW)).toBeInstanceOf(MemoryBlobStore);
    expect(createBlobStoreFromEnv({ MINIO_ENDPOINT: 'h:9000', MINIO_ACCESS_KEY: 'a', MINIO_SECRET_KEY: 's' }, NOW)).toBeInstanceOf(MemoryBlobStore);
  });
  it('z kompletem buduje MinioBlobStore i parsuje endpoint', () => {
    let seen: unknown;
    const s = createBlobStoreFromEnv(
      { MINIO_ENDPOINT: 'https://minio.local:9443', MINIO_ACCESS_KEY: 'a', MINIO_SECRET_KEY: 's', MINIO_BUCKET: 'b' }, NOW,
      (o) => { seen = o; return new FakeSdk(); },
    );
    expect(s).toBeInstanceOf(MinioBlobStore);
    expect(seen).toEqual({ endPoint: 'minio.local', port: 9443, useSSL: true, accessKey: 'a', secretKey: 's' });
    createBlobStoreFromEnv({ MINIO_ENDPOINT: 'minio:9000', MINIO_ACCESS_KEY: 'a', MINIO_SECRET_KEY: 's', MINIO_BUCKET: 'b' }, NOW, (o) => { seen = o; return new FakeSdk(); });
    expect(seen).toMatchObject({ endPoint: 'minio', port: 9000, useSSL: false });
  });
});

describe('createMinioObjectClient', () => {
  const full = { MINIO_ENDPOINT: 'minio:9000', MINIO_ACCESS_KEY: 'a', MINIO_SECRET_KEY: 's', MINIO_BUCKET: 'b' };
  it('bez kompletu zmiennych zwraca undefined', () => {
    expect(createMinioObjectClient({})).toBeUndefined();
    expect(createMinioObjectClient({ ...full, MINIO_BUCKET: ' ' })).toBeUndefined();
  });
  it('MINIO_USE_SSL=true wlacza TLS i port 443, URL https wygrywa z flaga', () => {
    let seen: unknown;
    const mk = (o: unknown) => { seen = o; return new FakeSdk(); };
    expect(createMinioObjectClient({ ...full, MINIO_ENDPOINT: 'minio.local', MINIO_USE_SSL: 'true' }, mk)).toBeInstanceOf(MinioObjectClient);
    expect(seen).toMatchObject({ endPoint: 'minio.local', port: 443, useSSL: true });
    createMinioObjectClient({ ...full, MINIO_ENDPOINT: 'http://m:9000', MINIO_USE_SSL: 'true' }, mk);
    expect(seen).toMatchObject({ endPoint: 'm', port: 9000, useSSL: false });
  });
  it('zwrocony klient dziala na atrapie SDK', async () => {
    const sdk = new FakeSdk();
    const c = createMinioObjectClient(full, () => sdk);
    await c?.putObject('k', Buffer.from('zz'), {});
    expect((await c?.getObject('k'))?.toString()).toBe('zz');
  });
});
