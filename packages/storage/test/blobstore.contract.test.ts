import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { BlobStore } from '../src/blob-store.js';
import { MemoryBlobStore } from '../src/memory-adapter.js';
import { MinioBlobStore } from '../src/minio-adapter.js';
import { FakeObjectClient } from './fake-object-client.js';
import { makeClock, makeStack } from './helpers.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const factories: Array<[string, () => Promise<{ store: BlobStore; advanceDays: (d: number) => void }>]> = [
  ['MemoryBlobStore', async () => { const c = makeClock(); return { store: new MemoryBlobStore(c.now), advanceDays: c.advanceDays }; }],
  ['MinioBlobStore (atrapa klienta)', async () => { const c = makeClock(); return { store: new MinioBlobStore(new FakeObjectClient(), c.now), advanceDays: c.advanceDays }; }],
  ['EncryptedBlobStore', async () => { const s = await makeStack(); return { store: s.store, advanceDays: s.clock.advanceDays }; }],
];

describe.each(factories)('kontrakt BlobStore: %s', (_n, make) => {
  it('put/get/head/list zachowuja bajty i sume SHA-256', async () => {
    const { store } = await make();
    const bytes = Buffer.from('tresc dokumentu');
    await store.put('docs/a.pdf', bytes, {});
    expect((await store.get('docs/a.pdf')).equals(bytes)).toBe(true);
    const h = await store.head('docs/a.pdf');
    expect(h?.sha256).toBe(sha(bytes));
    expect(h?.legalHold).toBe(false);
    await store.put('docs/b.pdf', Buffer.from('b'), {});
    await store.put('inne/c.pdf', Buffer.from('c'), {});
    expect(await store.list('docs/')).toEqual(['docs/a.pdf', 'docs/b.pdf']);
  });

  it('get nieistniejacego klucza zwraca NOT_FOUND, head undefined', async () => {
    const { store } = await make();
    expect(await store.head('x')).toBeUndefined();
    await expect(store.get('x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('nadpisanie istniejacego klucza jest odrzucone (ALREADY_EXISTS)', async () => {
    const { store } = await make();
    await store.put('k', Buffer.from('1'), {});
    await expect(store.put('k', Buffer.from('2'), {})).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
  });

  it('delete usuwa blob bez retencji', async () => {
    const { store } = await make();
    await store.put('k', Buffer.from('1'), {});
    await store.delete('k');
    expect(await store.head('k')).toBeUndefined();
  });

  it('delete przed retention_until: RETENTION_LOCKED z action, potem dozwolone', async () => {
    const { store, advanceDays } = await make();
    await store.put('k', Buffer.from('1'), { retentionUntil: new Date(Date.parse('2026-11-30T10:00:00Z') + 10 * 86_400_000) });
    const err = await store.delete('k').catch((e: unknown) => e);
    expect(err).toMatchObject({ code: 'RETENTION_LOCKED' });
    expect((err as { action: string }).action.length).toBeGreaterThan(10);
    advanceDays(11);
    await store.delete('k');
    expect(await store.head('k')).toBeUndefined();
  });

  it('legal hold blokuje delete mimo uplyniecia retencji i da sie zdjac', async () => {
    const { store, advanceDays } = await make();
    await store.put('k', Buffer.from('1'), { retentionUntil: new Date('2026-12-01T00:00:00Z') });
    await store.setLegalHold('k', true);
    advanceDays(365);
    await expect(store.delete('k')).rejects.toMatchObject({ code: 'RETENTION_LOCKED' });
    await store.setLegalHold('k', false);
    await store.delete('k');
    expect(await store.head('k')).toBeUndefined();
  });

  it('setLegalHold na nieistniejacym kluczu: NOT_FOUND', async () => {
    const { store } = await make();
    await expect(store.setLegalHold('nope', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
