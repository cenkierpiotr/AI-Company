import { X509Certificate, createDecipheriv, createCipheriv, createHash, publicEncrypt, randomBytes, constants, type KeyObject } from 'node:crypto';

export interface ExportEncryption {
  encryptedSymmetricKey: string;
  initializationVector: string;
}

export interface ExportCrypto {
  encryption: ExportEncryption;
  /** AES-256-CBC + PKCS#7: odszyfrowanie jednej czesci paczki (kazda czesc szyfrowana osobno, ten sam klucz i IV). */
  decryptPart(encrypted: Buffer): Buffer;
}

export const sha256Base64 = (b: Buffer): string => createHash('sha256').update(b).digest('base64');

/**
 * Klucz 32 B i IV 16 B generowane per eksport; klucz szyfrowany RSA-OAEP SHA-256 kluczem publicznym MF
 * (certyfikat SymmetricKeyEncryption z GET /security/public-key-certificates).
 */
export function createExportCrypto(mfPublic: X509Certificate | KeyObject): ExportCrypto {
  const key = randomBytes(32);
  const iv = randomBytes(16);
  const publicKey = mfPublic instanceof X509Certificate ? mfPublic.publicKey : mfPublic;
  const encryptedKey = publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return {
    encryption: { encryptedSymmetricKey: encryptedKey.toString('base64'), initializationVector: iv.toString('base64') },
    decryptPart(encrypted) {
      const d = createDecipheriv('aes-256-cbc', key, iv);
      return Buffer.concat([d.update(encrypted), d.final()]);
    },
  };
}

/** Szyfrowanie po stronie serwera (fake server/testy): ten sam algorytm co KSeF. */
export function aesCbcEncrypt(key: Buffer, iv: Buffer, plain: Buffer): Buffer {
  const c = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([c.update(plain), c.final()]);
}
