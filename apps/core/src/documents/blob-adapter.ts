import { createHash } from 'node:crypto';
import type { BlobPort } from './sign.js';

// W19: adapter BlobPort (waski port zapisu w apps/core) -> BlobStore (@acos/storage, ADR-0015).
// apps/core nie zalezy od @acos/storage w runtime, wiec uzywamy strukturalnego typu BlobStoreLike.

export interface BlobStoreLike {
  put(key: string, bytes: Buffer, meta: { contentType?: string; retentionUntil?: Date; subjectId?: string }): Promise<void>;
  get(key: string): Promise<Buffer>;
  head(key: string): Promise<{ sha256: string; size: number } | undefined>;
}

export type BlobAdapterErrorCode = 'STORE_FAILED' | 'INTEGRITY_FAILED' | 'CONFLICT';

export class BlobAdapterError extends Error {
  constructor(readonly code: BlobAdapterErrorCode, message: string, readonly action: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BlobAdapterError';
  }
}

export interface BlobAdapterOptions {
  contentType?: (key: string) => string | undefined;
  retentionUntil?: () => Date | undefined;
  /** false, gdy magazyn szyfruje (head.size dotyczy szyfrogramu); skrot SHA-256 jawnej tresci dalej jest sprawdzany. Domyslnie true. */
  verifySize?: boolean;
}

const sha256Hex = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const defaultContentType = (key: string): string | undefined =>
  key.endsWith('.pdf') ? 'application/pdf' : key.endsWith('.json') ? 'application/json' : undefined;

/** Zapis blobu z weryfikacja skrotu SHA-256. Idempotentny dla tej samej tresci; inna tresc pod tym samym kluczem to CONFLICT. */
export class BlobStoreAdapter implements BlobPort {
  constructor(private readonly store: BlobStoreLike, private readonly opts: BlobAdapterOptions = {}) {}

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const buf = Buffer.from(bytes);
    const expected = sha256Hex(buf);
    const meta: { contentType?: string; retentionUntil?: Date } = {};
    const ct = (this.opts.contentType ?? defaultContentType)(key);
    if (ct) meta.contentType = ct;
    const ret = this.opts.retentionUntil?.();
    if (ret) meta.retentionUntil = ret;

    try {
      await this.store.put(key, buf, meta);
    } catch (e) {
      if ((e as { code?: string }).code === 'ALREADY_EXISTS') {
        const head = await this.store.head(key);
        if (head && head.sha256 === expected) return;
        throw new BlobAdapterError('CONFLICT', `Blob "${key}" istnieje z inna trescia.`, 'Zapisz nowa wersje pod nowym kluczem (blobow nie nadpisujemy).', { cause: e });
      }
      throw new BlobAdapterError('STORE_FAILED', `Zapis bloba "${key}" nie powiodl sie.`, 'Sprawdz dostepnosc BlobStore i ponow operacje.', { cause: e });
    }

    const head = await this.store.head(key);
    if (!head || head.sha256 !== expected || (this.opts.verifySize !== false && head.size !== buf.length)) {
      throw new BlobAdapterError('INTEGRITY_FAILED', `Skrot bloba "${key}" po zapisie nie zgadza sie z oczekiwanym.`, 'Nie uzywaj tego bloba; ponow zapis i zbadaj magazyn.');
    }
  }

  /** Odczyt z weryfikacja skrotu (np. wobec skrotu wersji dokumentu). */
  async get(key: string, expectedSha256?: string): Promise<Uint8Array> {
    let bytes: Buffer;
    try {
      bytes = await this.store.get(key);
    } catch (e) {
      throw new BlobAdapterError('STORE_FAILED', `Odczyt bloba "${key}" nie powiodl sie.`, 'Sprawdz klucz i dostepnosc BlobStore.', { cause: e });
    }
    const actual = sha256Hex(bytes);
    if (expectedSha256 !== undefined && actual !== expectedSha256) {
      throw new BlobAdapterError('INTEGRITY_FAILED', `Skrot bloba "${key}" nie zgadza sie z oczekiwanym.`, 'Blob uszkodzony lub podmieniony: odtworz z kopii zapasowej.');
    }
    return bytes;
  }
}
