import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { MemoryBlobStore } from '@acos/storage';
import { BlobAdapterError, BlobStoreAdapter, type BlobStoreLike } from '../../src/documents/blob-adapter.js';
import { LetterGenerator } from '../../src/letters/generator.js';

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const NOW = new Date('2026-12-01T00:00:00Z');
const mk = () => {
  const store = new MemoryBlobStore(() => NOW);
  return { store, adapter: new BlobStoreAdapter(store) };
};
const data = new TextEncoder().encode('%PDF-1.4 test');

describe('BlobStoreAdapter', () => {
  it('zapisuje bajty, a skrot w BlobStore zgadza sie z trescia', async () => {
    const { store, adapter } = mk();
    await adapter.put('letters/a.pdf', data);
    const head = await store.head('letters/a.pdf');
    expect(head?.sha256).toBe(sha(data));
    expect(head?.size).toBe(data.length);
    expect(new Uint8Array(await store.get('letters/a.pdf'))).toEqual(data);
  });

  it('jest idempotentny dla tej samej tresci', async () => {
    const { adapter } = mk();
    await adapter.put('k', data);
    await expect(adapter.put('k', data)).resolves.toBeUndefined();
  });

  it('inna tresc pod tym samym kluczem to CONFLICT', async () => {
    const { adapter } = mk();
    await adapter.put('k', data);
    await expect(adapter.put('k', new Uint8Array([1, 2]))).rejects.toMatchObject({ name: 'BlobAdapterError', code: 'CONFLICT' });
  });

  it('blad magazynu to STORE_FAILED z przyczyna i action', async () => {
    const failing: BlobStoreLike = {
      put: async () => { throw new Error('boom'); }, get: async () => { throw new Error('boom'); }, head: async () => undefined,
    };
    const err = await new BlobStoreAdapter(failing).put('k', data).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BlobAdapterError);
    expect((err as BlobAdapterError).code).toBe('STORE_FAILED');
    expect((err as BlobAdapterError).action).not.toBe('');
    expect((err as BlobAdapterError).cause).toBeInstanceOf(Error);
  });

  it('wykrywa niezgodny skrot po zapisie (INTEGRITY_FAILED)', async () => {
    const { store } = mk();
    const lying: BlobStoreLike = {
      put: (k, b, m) => store.put(k, b, m), get: (k) => store.get(k),
      head: async () => ({ sha256: 'deadbeef', size: data.length }),
    };
    await expect(new BlobStoreAdapter(lying).put('k', data)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
  });

  it('wykrywa niezgodny rozmiar i brak head po zapisie', async () => {
    const { store } = mk();
    const noHead: BlobStoreLike = { put: (k, b, m) => store.put(k, b, m), get: (k) => store.get(k), head: async () => undefined };
    await expect(new BlobStoreAdapter(noHead).put('k', data)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
    const badSize: BlobStoreLike = { put: (k, b, m) => store.put(k, b, m), get: (k) => store.get(k), head: async () => ({ sha256: sha(data), size: 1 }) };
    await expect(new BlobStoreAdapter(badSize).put('k2', data)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
  });

  it('przekazuje retencje do BlobStore', async () => {
    const store = new MemoryBlobStore(() => NOW);
    const until = new Date('2031-12-01T00:00:00Z');
    const adapter = new BlobStoreAdapter(store, { retentionUntil: () => until });
    await adapter.put('letters/b.pdf', data);
    expect((await store.head('letters/b.pdf'))?.retentionUntil).toEqual(until);
    await expect(store.delete('letters/b.pdf')).rejects.toMatchObject({ code: 'RETENTION_LOCKED' });
  });

  it('get weryfikuje skrot: podmiana w magazynie jest wykrywana', async () => {
    const { store, adapter } = mk();
    await adapter.put('k', data);
    expect(await adapter.get('k', sha(data))).toEqual(Buffer.from(data));
    await store.overwriteForTest('k', Buffer.from('podmieniony'));
    await expect(adapter.get('k', sha(data))).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
  });

  it('get nieistniejacego klucza to STORE_FAILED', async () => {
    const { adapter } = mk();
    await expect(adapter.get('brak')).rejects.toMatchObject({ code: 'STORE_FAILED' });
  });

  it('spelnia BlobPort dla LetterGenerator (pismo laduje w BlobStore)', async () => {
    const { store, adapter } = mk();
    const svc = { create: async (i: { file: unknown }) => ({ ok: true, document: { id: 'd1', file: i.file } }) };
    const gen = new LetterGenerator({ svc: svc as never, blobs: adapter, clock: { now: () => NOW } as never });
    const r = await gen.generate({
      template: 'Szanowni {{x}}', vars: { x: 'Panstwo' }, title: 'T', author: { kind: 'human', id: 'p1' },
      actor: { personId: 'p1', role: 'owner' }, docType: 'LET', orgUnitId: null, retentionClass: 'ret-5y', steps: [], correlationId: 'c',
    } as never);
    if (!r.ok) throw new Error('generate failed');
    expect((await store.head(r.blobKey))?.sha256).toBe(r.sha256);
  });
});

describe('BlobStoreAdapter verifySize', () => {
  it('verifySize=false pomija porownanie rozmiaru (magazyn szyfrujacy), skrot nadal sprawdzany', async () => {
    const store = new MemoryBlobStore(() => NOW);
    const inflated: BlobStoreLike = {
      put: (k, b, m) => store.put(k, b, m),
      get: (k) => store.get(k),
      head: async (k) => { const h = await store.head(k); return h ? { sha256: h.sha256, size: h.size + 52 } : undefined; },
    };
    await expect(new BlobStoreAdapter(inflated).put('x', data)).rejects.toMatchObject({ code: 'INTEGRITY_FAILED' });
    await expect(new BlobStoreAdapter(inflated, { verifySize: false }).put('y', data)).resolves.toBeUndefined();
  });
});
