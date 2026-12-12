import { CryptoError } from '@acos/crypto';
import { describe, expect, it } from 'vitest';
import { guardCrypto } from '../src/repos/crypto-error.js';

describe('guardCrypto', () => {
  it('zwraca wartość przy sukcesie', async () => {
    expect(await guardCrypto('c-1', async () => 42)).toEqual({ ok: true, value: 42 });
  });
  it('CryptoError mapuje na ActionableError z correlation_id', async () => {
    const r = await guardCrypto('c-2', async () => {
      throw new CryptoError('SUBJECT_SHREDDED', 'zniszczony', 'sprawdź shred_log');
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('NOT_FOUND');
      expect(r.error.correlation_id).toBe('c-2');
    }
  });
  it('nieznany błąd to INTERNAL bez wycieku treści', async () => {
    const r = await guardCrypto('c-3', async () => {
      throw new Error('connection to jan@example.com failed');
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('INTERNAL');
      expect(r.error.message).not.toContain('jan@example.com');
    }
  });
});
