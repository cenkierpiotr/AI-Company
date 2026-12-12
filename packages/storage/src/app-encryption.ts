import { createHash } from 'node:crypto';
import { CryptoError, decryptField, encryptField, type SubjectKeys } from '@acos/crypto';
import { StorageError, type BlobHead, type BlobMeta, type BlobStore } from './blob-store.js';

const KEYID_LEN = 36; // UUID
const blobSubject = (key: string) => `blob:${key}`;
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

type Sha = { sha256: string };

/**
 * Szyfrowanie kopertowe nad dowolnym BlobStore: DEK per blob. Dla blobow z PII DEK jest kluczem
 * osoby (subject_keys), wiec shred(subjectId) niszczy dostep do wszystkich jej blobow. Dla pozostalych
 * DEK jest per blob (podmiot `blob:<key>`) i ginie przy usunieciu bloba.
 * Format w magazynie: keyId(36 ASCII) | szyfrogram z @acos/crypto (wersja|nonce|ct|tag).
 */
export class EncryptedBlobStore implements BlobStore {
  constructor(
    private readonly inner: BlobStore,
    private readonly keys: SubjectKeys,
  ) {}

  async put(key: string, bytes: Buffer, meta: BlobMeta): Promise<void> {
    const subject = meta.subjectId ?? blobSubject(key);
    const { keyId, ciphertext } = await encryptField(this.keys, subject, key, bytes);
    await this.inner.put(key, Buffer.concat([Buffer.from(keyId, 'ascii'), ciphertext]), { ...meta, sha256: sha256(bytes) } as BlobMeta & Sha);
  }

  async get(key: string): Promise<Buffer> {
    const [raw, head] = await Promise.all([this.inner.get(key), this.inner.head(key)]);
    if (!head) throw new StorageError('NOT_FOUND', `Brak bloba "${key}".`, 'Sprawdz klucz (list).');
    const keyId = raw.subarray(0, KEYID_LEN).toString('ascii');
    let plain: Buffer;
    try {
      plain = await decryptField(this.keys, head.subjectId ?? blobSubject(key), key, keyId, raw.subarray(KEYID_LEN));
    } catch (e) {
      if (e instanceof CryptoError) {
        if (e.code === 'SUBJECT_SHREDDED') throw new StorageError('SUBJECT_SHREDDED', `Blob "${key}" jest nieodczytywalny: klucz zostal zniszczony.`, e.action);
        if (e.code === 'DECRYPT_FAILED') throw new StorageError('INTEGRITY_FAILED', `Blob "${key}" nie przeszedl weryfikacji szyfrogramu.`, 'Odtworz blob z kopii zapasowej i porownaj sume z tabela blobs.');
      }
      throw e;
    }
    if (sha256(plain) !== head.sha256) {
      throw new StorageError('INTEGRITY_FAILED', `Suma SHA-256 bloba "${key}" nie zgadza sie z rejestrem.`, 'Odtworz blob z kopii zapasowej i porownaj sume z tabela blobs.');
    }
    return plain;
  }

  async head(key: string): Promise<BlobHead | undefined> {
    const h = await this.inner.head(key);
    if (!h) return undefined;
    let shredded = h.shredded;
    if (h.subjectId) {
      try {
        const { dek } = await this.keys.getDek(h.subjectId);
        dek.fill(0);
      } catch (e) {
        if (e instanceof CryptoError && e.code === 'SUBJECT_SHREDDED') shredded = true;
        else if (!(e instanceof CryptoError && e.code === 'KEY_NOT_FOUND')) throw e;
      }
    }
    return { ...h, shredded };
  }

  async delete(key: string): Promise<void> {
    const h = await this.inner.head(key);
    await this.inner.delete(key); // rzuca RETENTION_LOCKED przed jakimkolwiek zniszczeniem klucza
    if (h && !h.subjectId) await this.keys.shred(blobSubject(key));
  }

  setLegalHold(key: string, hold: boolean): Promise<void> {
    return this.inner.setLegalHold(key, hold);
  }

  list(prefix: string): Promise<string[]> {
    return this.inner.list(prefix);
  }
}
