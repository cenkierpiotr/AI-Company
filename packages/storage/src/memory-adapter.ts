import { createHash } from 'node:crypto';
import { StorageError, type BlobHead, type BlobMeta, type BlobStore } from './blob-store.js';

interface Row {
  bytes: Buffer;
  head: BlobHead;
}

/** Adapter pamieciowy (testy i dev). Egzekwuje retencje i legal hold tak jak adapter MinIO. */
export class MemoryBlobStore implements BlobStore {
  private readonly rows = new Map<string, Row>();

  constructor(private readonly now: () => Date) {}

  async put(key: string, bytes: Buffer, meta: BlobMeta & { sha256?: string }): Promise<void> {
    if (this.rows.has(key)) {
      throw new StorageError('ALREADY_EXISTS', `Blob "${key}" juz istnieje.`, 'Blobow nie nadpisujemy: zapisz nowa wersje pod nowym kluczem.');
    }
    this.rows.set(key, {
      bytes: Buffer.from(bytes),
      head: {
        key,
        sha256: meta.sha256 ?? createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length,
        retentionUntil: meta.retentionUntil ?? null,
        legalHold: false,
        subjectId: meta.subjectId ?? null,
        shredded: false,
        createdAt: this.now(),
      },
    });
  }

  private row(key: string): Row {
    const r = this.rows.get(key);
    if (!r) throw new StorageError('NOT_FOUND', `Brak bloba "${key}".`, 'Sprawdz klucz (list) lub czy blob nie zostal usuniety po retencji.');
    return r;
  }

  async get(key: string): Promise<Buffer> {
    return Buffer.from(this.row(key).bytes);
  }

  async head(key: string): Promise<BlobHead | undefined> {
    const r = this.rows.get(key);
    return r ? { ...r.head } : undefined;
  }

  async delete(key: string): Promise<void> {
    const { head } = this.row(key);
    if (head.legalHold) {
      throw new StorageError('RETENTION_LOCKED', `Blob "${key}" ma wlaczony legal hold.`, 'Zdejmij legal hold (setLegalHold false) po decyzji prawnej, potem ponow usuniecie.');
    }
    if (head.retentionUntil && this.now() < head.retentionUntil) {
      throw new StorageError('RETENTION_LOCKED', `Blob "${key}" jest objety retencja do ${head.retentionUntil.toISOString()}.`, 'Poczekaj do konca retencji; wczesniejsze usuniecie danych osobowych realizuj przez crypto-shredding.');
    }
    this.rows.delete(key);
  }

  async setLegalHold(key: string, hold: boolean): Promise<void> {
    this.row(key).head.legalHold = hold;
  }

  async list(prefix: string): Promise<string[]> {
    return [...this.rows.keys()].filter((k) => k.startsWith(prefix)).sort();
  }

  /** Tylko testy: symuluje manipulacje danymi w magazynie. */
  async overwriteForTest(key: string, bytes: Buffer): Promise<void> {
    this.row(key).bytes = Buffer.from(bytes);
  }
}
