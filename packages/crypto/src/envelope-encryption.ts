import { aesGcmDecrypt, aesGcmEncrypt, NONCE_LEN, TAG_LEN } from './aes-gcm.js';
import { CryptoError } from './errors.js';
import type { SubjectKeys } from './subject-keys.js';

const VERSION = 0x01;
const aad = (subjectId: string, keyId: string, field: string) =>
  Buffer.from(`${subjectId}|${keyId}|${field}`, 'utf8');

export async function encryptField(
  keys: SubjectKeys,
  subjectId: string,
  field: string,
  plaintext: Buffer,
): Promise<{ keyId: string; ciphertext: Buffer }> {
  const { keyId, dek } = await keys.getOrCreate(subjectId);
  let nonce: Buffer, ciphertext: Buffer, tag: Buffer;
  try {
    ({ nonce, ciphertext, tag } = aesGcmEncrypt(dek, plaintext, aad(subjectId, keyId, field)));
  } finally {
    dek.fill(0);
  }
  return { keyId, ciphertext: Buffer.concat([Buffer.from([VERSION]), nonce, ciphertext, tag]) };
}

export async function decryptField(
  keys: SubjectKeys,
  subjectId: string,
  field: string,
  keyId: string,
  data: Buffer,
): Promise<Buffer> {
  const { dek } = await keys.getDek(subjectId);
  if (data.length < 1 + NONCE_LEN + TAG_LEN || data[0] !== VERSION) {
    dek.fill(0);
    throw new CryptoError('DECRYPT_FAILED', 'Nieprawidłowy format szyfrogramu.', 'Sprawdź wersję koperty.');
  }
  const nonce = data.subarray(1, 1 + NONCE_LEN);
  const tag = data.subarray(data.length - TAG_LEN);
  const ct = data.subarray(1 + NONCE_LEN, data.length - TAG_LEN);
  try {
    return aesGcmDecrypt(dek, nonce, ct, tag, aad(subjectId, keyId, field));
  } finally {
    dek.fill(0);
  }
}
