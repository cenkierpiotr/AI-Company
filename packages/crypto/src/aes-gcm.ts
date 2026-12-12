import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoError } from './errors.js';

export const NONCE_LEN = 12;
export const TAG_LEN = 16;
export const KEY_LEN = 32;

function checkKey(key: Buffer): void {
  if (key.length !== KEY_LEN) {
    throw new CryptoError('INVALID_INPUT', 'Klucz AES-256 musi mieć 32 bajty.', 'Sprawdź długość klucza.');
  }
}

/** Jawny nonce: tylko dla wektorów testowych i użytku wewnętrznego. */
export function aesGcmEncryptWithNonce(
  key: Buffer,
  nonce: Buffer,
  plaintext: Buffer,
  aad: Buffer,
): { ciphertext: Buffer; tag: Buffer } {
  checkKey(key);
  if (nonce.length !== NONCE_LEN) {
    throw new CryptoError('INVALID_INPUT', 'Nonce GCM musi mieć 12 bajtów.', 'Użyj losowego nonce 96 bit.');
  }
  const c = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN });
  c.setAAD(aad);
  const ciphertext = Buffer.concat([c.update(plaintext), c.final()]);
  return { ciphertext, tag: c.getAuthTag() };
}

export function aesGcmEncrypt(key: Buffer, plaintext: Buffer, aad: Buffer) {
  const nonce = randomBytes(NONCE_LEN);
  return { nonce, ...aesGcmEncryptWithNonce(key, nonce, plaintext, aad) };
}

export function aesGcmDecrypt(
  key: Buffer,
  nonce: Buffer,
  ciphertext: Buffer,
  tag: Buffer,
  aad: Buffer,
): Buffer {
  checkKey(key);
  try {
    const d = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_LEN });
    d.setAAD(aad);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ciphertext), d.final()]);
  } catch {
    throw new CryptoError(
      'DECRYPT_FAILED',
      'Uwierzytelnienie szyfrogramu nie powiodło się.',
      'Sprawdź subject_id, key_id, nazwę pola i integralność danych.',
    );
  }
}
