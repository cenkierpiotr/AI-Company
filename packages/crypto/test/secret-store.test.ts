import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CryptoError } from '../src/errors.js';
import { InMemorySecretStore, SopsAgeSecretStore } from '../src/secret-store.js';

const hasBin = (b: string) => spawnSync('which', [b]).status === 0;

describe('InMemorySecretStore', () => {
  it('set/get/has', async () => {
    const s = new InMemorySecretStore();
    expect(await s.has('a')).toBe(false);
    await s.set('a', Buffer.from('x'));
    expect(await s.has('a')).toBe(true);
    expect((await s.get('a')).toString()).toBe('x');
  });

  it('brak sekretu: SECRET_NOT_FOUND z action', async () => {
    const s = new InMemorySecretStore();
    await expect(s.get('brak')).rejects.toMatchObject({ code: 'SECRET_NOT_FOUND' });
    await expect(s.get('brak')).rejects.toBeInstanceOf(CryptoError);
  });
});

// Testy startuja procesy age-keygen/sops: pod obciazeniem CPU 5 s nie wystarcza.
describe.skipIf(!hasBin('age-keygen') || !hasBin('sops'))('SopsAgeSecretStore', { timeout: 60_000 }, () => {
  async function setup() {
    const dir = await mkdtemp(join(tmpdir(), 'acos-sops-'));
    const keyFile = join(dir, 'age.key');
    execFileSync('age-keygen', ['-o', keyFile], { stdio: 'pipe' });
    const pub = (await readFile(keyFile, 'utf8')).match(/public key: (age1\w+)/)?.[1] ?? '';
    const filePath = join(dir, 'secrets.enc.json');
    return { store: new SopsAgeSecretStore({ filePath, ageRecipient: pub, ageKeyFile: keyFile }), filePath };
  }

  it('round-trip, plik nie zawiera wartości jawnie', async () => {
    const { store, filePath } = await setup();
    const value = Buffer.from('0123456789abcdef0123456789abcdef');
    await store.set('kek-1', value);
    expect((await store.get('kek-1')).equals(value)).toBe(true);
    expect(await store.has('kek-1')).toBe(true);
    const raw = await readFile(filePath, 'utf8');
    expect(raw).not.toContain(value.toString());
    expect(raw).not.toContain(value.toString('base64'));
  });

  it('brak sekretu: SECRET_NOT_FOUND', async () => {
    const { store } = await setup();
    await store.set('a', Buffer.from('x'));
    await expect(store.get('nie-ma')).rejects.toMatchObject({ code: 'SECRET_NOT_FOUND' });
  });
});
