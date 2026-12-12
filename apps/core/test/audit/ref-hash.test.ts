import { afterEach, describe, expect, it, vi } from 'vitest';
import { initRefHashKey, parseRefHashKey, refHash, resetRefHashKey } from '../../src/audit/meta.js';

const K1 = Buffer.alloc(32, 1);
const K2 = Buffer.alloc(32, 2);

afterEach(() => {
  resetRefHashKey();
  vi.unstubAllEnvs();
});

describe('refHash (HMAC-SHA256 kluczem instancji)', () => {
  it('ten sam input i klucz daje ten sam hash (16 znaków hex)', () => {
    initRefHashKey(K1);
    expect(refHash('klient-1')).toBe(refHash('klient-1'));
    expect(refHash('klient-1')).toMatch(/^[0-9a-f]{16}$/);
    expect(refHash('klient-2')).not.toBe(refHash('klient-1'));
  });

  it('inny klucz daje inny hash', () => {
    initRefHashKey(K1);
    const a = refHash('a@b.pl');
    initRefHashKey(K2);
    expect(refHash('a@b.pl')).not.toBe(a);
  });

  it('odrzuca klucz krótszy niż 32 bajty', () => {
    expect(() => initRefHashKey(Buffer.alloc(31, 1))).toThrow(/32 bajt/);
  });

  it('na produkcji bez klucza rzuca błąd (fail closed), poza produkcją działa klucz testowy', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => refHash('x')).toThrow(/Brak klucza HMAC/);
    initRefHashKey(K1);
    expect(refHash('x')).toMatch(/^[0-9a-f]{16}$/);
    resetRefHashKey();
    vi.stubEnv('NODE_ENV', 'test');
    expect(refHash('x')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('parseRefHashKey: hex 64 znaki daje 32 bajty, krótszy tekst zostaje UTF-8', () => {
    expect(parseRefHashKey(`${'ab'.repeat(32)}\n`).length).toBe(32);
    expect(parseRefHashKey('krotki').length).toBe(6);
  });
});
