import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aesGcmDecrypt } from '../src/aes-gcm.js';
import { CryptoError } from '../src/errors.js';
import { decryptField, encryptField } from '../src/envelope-encryption.js';
import { SopsAgeSecretStore } from '../src/secret-store.js';
import type { SubjectKeys } from '../src/subject-keys.js';
import { makeKeys } from './helpers.js';

describe('review 2026-11-30: crypto', () => {
  it('K1: równoległe getOrCreate dla nowego podmiotu nie gubi DEK', async () => {
    const { keys } = await makeKeys();
    const [a, b] = await Promise.all([
      encryptField(keys, 's1', 'email', Buffer.from('a')),
      encryptField(keys, 's1', 'phone', Buffer.from('b')),
    ]);
    expect((await decryptField(keys, 's1', 'email', a.keyId, a.ciphertext)).toString()).toBe('a');
    expect((await decryptField(keys, 's1', 'phone', b.keyId, b.ciphertext)).toString()).toBe('b');
  });

  it('K2: rotateKek nie wskrzesza klucza zniszczonego w trakcie rotacji', async () => {
    const { keys, secrets, repo } = await makeKeys();
    await keys.getOrCreate('s1');
    await secrets.set('kek-2', randomBytes(32));
    const origGet = secrets.get.bind(secrets);
    let shredded = false;
    secrets.get = async (n: string) => {
      const v = await origGet(n);
      if (n === 'kek-1' && !shredded) {
        shredded = true;
        await keys.shred('s1');
      }
      return v;
    };
    await keys.rotateKek('kek-2');
    const r = await repo.get('s1');
    expect(r?.wrappedKey).toBeNull();
    expect(r?.destroyedAt).not.toBeNull();
  });

  it('K3: encryptField i decryptField zerują DEK po użyciu', async () => {
    const dek = randomBytes(32);
    const { keys } = await makeKeys();
    const real = await keys.getOrCreate('s1');
    const enc = await encryptField(keys, 's1', 'f', Buffer.from('x'));
    const d1 = Buffer.from(real.dek);
    const fake = { getOrCreate: async () => ({ keyId: real.keyId, dek: d1 }) } as unknown as SubjectKeys;
    await encryptField(fake, 's1', 'f', Buffer.from('x'));
    expect(d1.equals(Buffer.alloc(32))).toBe(true);
    const d2 = Buffer.from(real.dek);
    const fake2 = { getDek: async () => ({ keyId: real.keyId, dek: d2 }) } as unknown as SubjectKeys;
    await decryptField(fake2, 's1', 'f', enc.keyId, enc.ciphertext);
    expect(d2.equals(Buffer.alloc(32))).toBe(true);
    void dek;
  });

  it('K4: aesGcmDecrypt odrzuca zły nonce i skrócony tag jako DECRYPT_FAILED', () => {
    const key = randomBytes(32);
    for (const [n, t] of [
      [randomBytes(8), randomBytes(16)],
      [randomBytes(12), randomBytes(4)],
    ] as const) {
      try {
        aesGcmDecrypt(key, n, Buffer.from('x'), t, Buffer.alloc(0));
        expect.unreachable();
      } catch (e) {
        expect((e as CryptoError).code).toBe('DECRYPT_FAILED');
      }
    }
  });

  it('K5: SopsAgeSecretStore nie traktuje błędu odczytu pliku jako "brak sekretów"', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sops-'));
    // katalog zamiast pliku: odczyt kończy się EISDIR, nie ENOENT
    const store = new SopsAgeSecretStore({ filePath: dir, ageRecipient: 'x', ageKeyFile: 'x', sopsBin: 'true' });
    await expect(store.has('kek-1')).rejects.toThrow();
  });

  it('K6: równoległe set() w SopsAgeSecretStore nie gubią sekretów', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sops-'));
    const fake = join(dir, 'fakesops.sh');
    // atrapa: encrypt i decrypt = cat pliku (ostatni argument)
    await writeFile(fake, '#!/bin/sh\nif [ "$1" = encrypt ]; then sleep 0.1; eval "cat \\"\\${$#}\\""; else eval "cat \\"\\${$#}\\""; fi\n');
    await chmod(fake, 0o755);
    const store = new SopsAgeSecretStore({
      filePath: join(dir, 's.json'),
      ageRecipient: 'x',
      ageKeyFile: 'x',
      sopsBin: fake,
    });
    await Promise.all([store.set('a', Buffer.from('1')), store.set('b', Buffer.from('2')), store.set('c', Buffer.from('3'))]);
    expect(await store.has('a')).toBe(true);
    expect(await store.has('b')).toBe(true);
    expect(await store.has('c')).toBe(true);
  });
});
