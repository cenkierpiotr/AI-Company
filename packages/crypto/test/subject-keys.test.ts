import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { encryptField } from '../src/envelope-encryption.js';
import { makeKeys } from './helpers.js';

describe('SubjectKeys', () => {
  it('getOrCreate jest idempotentne, różne osoby mają różne DEK', async () => {
    const { keys } = await makeKeys();
    const a1 = await keys.getOrCreate('a');
    const a2 = await keys.getOrCreate('a');
    const b = await keys.getOrCreate('b');
    expect(a1.keyId).toBe(a2.keyId);
    expect(a1.dek.equals(a2.dek)).toBe(true);
    expect(a1.dek.length).toBe(32);
    expect(a1.dek.equals(b.dek)).toBe(false);
  });

  it('KEY_NOT_FOUND dla nieznanej osoby', async () => {
    const { keys } = await makeKeys();
    await expect(keys.getDek('nikt')).rejects.toMatchObject({ code: 'KEY_NOT_FOUND' });
  });

  it('KEK ani DEK nigdy nie trafiają do logów', async () => {
    const { keys, secrets, entries, kek1 } = await makeKeys();
    const { dek } = await keys.getOrCreate('a');
    await encryptField(keys, 'a', 'f', Buffer.from('x'));
    const kek2 = randomBytes(32);
    await secrets.set('kek-2', kek2);
    await keys.rotateKek('kek-2');
    await keys.shred('a');
    expect(entries.length).toBeGreaterThan(0);
    const dump = JSON.stringify(entries);
    for (const secret of [kek1, kek2, dek]) {
      for (const enc of ['hex', 'base64', 'base64url'] as const) {
        expect(dump).not.toContain(secret.toString(enc));
      }
    }
  });
});
