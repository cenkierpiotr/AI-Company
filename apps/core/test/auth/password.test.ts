import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from '../../src/auth/password.js';
import { FAST_ARGON } from './helpers.js';

describe('hasła argon2id', () => {
  it('hash ma format PHC argon2id i unikalną sól', async () => {
    const a = await hashPassword('tajne-haslo-1', FAST_ARGON);
    const b = await hashPassword('tajne-haslo-1', FAST_ARGON);
    expect(a).toMatch(/^\$argon2id\$v=19\$m=64,t=1,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('tajne-haslo-1');
  });

  it('weryfikuje poprawne hasło i odrzuca błędne', async () => {
    const h = await hashPassword('tajne-haslo-1', FAST_ARGON);
    expect(await verifyPassword('tajne-haslo-1', h)).toBe(true);
    expect(await verifyPassword('tajne-haslo-2', h)).toBe(false);
  });

  it('odrzuca zepsuty lub obcy hash bez wyjątku', async () => {
    expect(await verifyPassword('x', 'nie-hash')).toBe(false);
    expect(await verifyPassword('x', '$argon2i$v=19$m=64,t=1,p=1$AAAA$BBBB')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
  });

  it('needsRehash wykrywa słabsze parametry niż docelowe', async () => {
    const weak = await hashPassword('x', FAST_ARGON);
    expect(needsRehash(weak, FAST_ARGON)).toBe(false);
    expect(needsRehash(weak, { memory: 128, passes: 1 })).toBe(true);
  });
});
