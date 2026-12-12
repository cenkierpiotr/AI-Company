import { describe, expect, it } from 'vitest';
import { aesGcmDecrypt, aesGcmEncryptWithNonce } from '../src/aes-gcm.js';
import { CryptoError } from '../src/errors.js';

const hex = (s: string) => Buffer.from(s, 'hex');

describe('AES-256-GCM, wektory McGrew-Viega / NIST', () => {
  const key = hex('feffe9928665731c6d6a8f9467308308feffe9928665731c6d6a8f9467308308');
  const iv = hex('cafebabefacedbaddecaf888');
  const p = hex(
    'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b391aafd255',
  );
  const c = hex(
    '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662898015ad',
  );
  const t = hex('b094dac5d93471bdec1a502270e3cc6c');

  it('Test Case 15: szyfrowanie zgodne z wektorem', () => {
    const r = aesGcmEncryptWithNonce(key, iv, p, Buffer.alloc(0));
    expect(r.ciphertext.equals(c)).toBe(true);
    expect(r.tag.equals(t)).toBe(true);
  });

  it('Test Case 15: odszyfrowanie zgodne z wektorem', () => {
    expect(aesGcmDecrypt(key, iv, c, t, Buffer.alloc(0)).equals(p)).toBe(true);
  });

  it('klucz zerowy, nonce zerowy, pusty plaintext: tag 530f8afb...', () => {
    const r = aesGcmEncryptWithNonce(Buffer.alloc(32), Buffer.alloc(12), Buffer.alloc(0), Buffer.alloc(0));
    expect(r.tag.toString('hex')).toBe('530f8afbc74536b9a963b4f1c4cb738b');
    expect(r.ciphertext.length).toBe(0);
  });

  it('zmieniony tag lub AAD daje DECRYPT_FAILED', () => {
    const badTag = Buffer.from(t);
    badTag[0] = (badTag[0] ?? 0) ^ 1;
    expect(() => aesGcmDecrypt(key, iv, c, badTag, Buffer.alloc(0))).toThrowError(CryptoError);
    try {
      aesGcmDecrypt(key, iv, c, t, Buffer.from('inne-aad'));
      expect.unreachable();
    } catch (e) {
      expect((e as CryptoError).code).toBe('DECRYPT_FAILED');
    }
  });
});
