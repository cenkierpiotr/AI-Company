import { describe, expect, it } from 'vitest';
import { MinioBlobStore } from '../src/minio-adapter.js';
import { EncryptedBlobStore } from '../src/app-encryption.js';
import { FakeObjectClient } from './fake-object-client.js';
import { makeClock, makeStack } from './helpers.js';

describe('MinioBlobStore: zachowanie specyficzne dla S3', () => {
  it('delete zablokowany retencja nie wola removeObject na kliencie', async () => {
    const c = makeClock();
    const client = new FakeObjectClient();
    const store = new MinioBlobStore(client, c.now);
    await store.put('k', Buffer.from('x'), { retentionUntil: new Date('2027-01-01T00:00:00Z') });
    await expect(store.delete('k')).rejects.toMatchObject({ code: 'RETENTION_LOCKED' });
    expect(client.calls).not.toContain('remove');
  });

  it('metadane (retencja, podmiot, hold) przezywaja odczyt head', async () => {
    const c = makeClock();
    const store = new MinioBlobStore(new FakeObjectClient(), c.now);
    await store.put('k', Buffer.from('abc'), { subjectId: '11111111-1111-1111-1111-111111111111', retentionUntil: new Date('2027-01-01T00:00:00Z') });
    await store.setLegalHold('k', true);
    const h = await store.head('k');
    expect(h).toMatchObject({ size: 3, legalHold: true, subjectId: '11111111-1111-1111-1111-111111111111', shredded: false });
    expect(h?.retentionUntil?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('w magazynie lezy szyfrogram, nigdy jawna tresc (stos Encrypted + Minio)', async () => {
    const { clock, keys } = await makeStack();
    const client = new FakeObjectClient();
    const store = new EncryptedBlobStore(new MinioBlobStore(client, clock.now), keys);
    const plain = Buffer.from('PESEL 44051401359 tajne');
    await store.put('docs/x', plain, {});
    expect(client.objects.get('docs/x')!.bytes.includes(plain)).toBe(false);
    expect((await store.get('docs/x')).equals(plain)).toBe(true);
  });
});
