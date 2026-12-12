import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { decryptField, encryptField } from '../src/envelope-encryption.js';
import { CryptoError } from '../src/errors.js';
import { FIXED_NOW, makeKeys } from './helpers.js';

const pt = Buffer.from('Jan Kowalski, PESEL 00000000000');

describe('szyfrowanie kopertowe', () => {
  it('round-trip', async () => {
    const { keys } = await makeKeys();
    const { keyId, ciphertext } = await encryptField(keys, 'osoba-1', 'full_name', pt);
    expect(ciphertext[0]).toBe(0x01);
    expect((await decryptField(keys, 'osoba-1', 'full_name', keyId, ciphertext)).equals(pt)).toBe(true);
  });

  it('inne pole lub inna osoba: DECRYPT_FAILED (AAD)', async () => {
    const { keys } = await makeKeys();
    const { keyId, ciphertext } = await encryptField(keys, 'osoba-1', 'full_name', pt);
    await expect(decryptField(keys, 'osoba-1', 'email', keyId, ciphertext)).rejects.toMatchObject({
      code: 'DECRYPT_FAILED',
    });
    await keys.getOrCreate('osoba-2');
    await expect(decryptField(keys, 'osoba-2', 'full_name', keyId, ciphertext)).rejects.toMatchObject({
      code: 'DECRYPT_FAILED',
    });
  });

  it('po shred: SUBJECT_SHREDDED z Actionable Error przy odczycie i zapisie', async () => {
    const { keys } = await makeKeys();
    const { keyId, ciphertext } = await encryptField(keys, 'osoba-1', 'f', pt);
    await keys.shred('osoba-1');
    for (const op of [
      () => decryptField(keys, 'osoba-1', 'f', keyId, ciphertext),
      () => encryptField(keys, 'osoba-1', 'f', pt),
    ]) {
      try {
        await op();
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(CryptoError);
        expect((e as CryptoError).code).toBe('SUBJECT_SHREDDED');
        expect((e as CryptoError).action.length).toBeGreaterThan(0);
      }
    }
  });

  it('nonce nigdy się nie powtarza w 10 000 szyfrowań', async () => {
    const { keys } = await makeKeys();
    const nonces = new Set<string>();
    for (let i = 0; i < 10_000; i++) {
      const { ciphertext } = await encryptField(keys, 'osoba-1', 'f', randomBytes(8));
      nonces.add(ciphertext.subarray(1, 13).toString('hex'));
    }
    expect(nonces.size).toBe(10_000);
    // Sporadyczne porazki wynikaly z domyslnego timeoutu 5 s pod obciazonym CPU
    // (10 000 x unwrap DEK + AES-GCM). Generator nonce to CSPRNG, nie kolizja.
  }, 120_000);

  it('rotacja KEK: stare szyfrogramy działają, bez przeszyfrowania danych', async () => {
    const { keys, secrets, repo } = await makeKeys();
    const { keyId, ciphertext } = await encryptField(keys, 'osoba-1', 'f', pt);
    const before = Buffer.from(ciphertext);
    const wrappedBefore = (await repo.get('osoba-1'))?.wrappedKey;
    await secrets.set('kek-2', randomBytes(32));
    expect(await keys.rotateKek('kek-2')).toBe(1);
    const rec = await repo.get('osoba-1');
    expect(rec?.kekId).toBe('kek-2');
    expect(rec?.keyId).toBe(keyId);
    expect(rec?.wrappedKey?.equals(wrappedBefore as Buffer)).toBe(false);
    expect((await decryptField(keys, 'osoba-1', 'f', keyId, ciphertext)).equals(pt)).toBe(true);
    expect(ciphertext.equals(before)).toBe(true);
  });

  it('shred zeruje wrappedKey, ustawia destroyedAt, wpis do shred_log, idempotentny', async () => {
    const { keys, repo, shredded } = await makeKeys();
    await encryptField(keys, 'osoba-1', 'f', pt);
    await keys.shred('osoba-1');
    const rec = await repo.get('osoba-1');
    expect(rec?.wrappedKey).toBeNull();
    expect(rec?.destroyedAt).toEqual(FIXED_NOW);
    expect(shredded).toHaveLength(1);
    await keys.shred('osoba-1');
    expect(shredded).toHaveLength(1);
  });
});
