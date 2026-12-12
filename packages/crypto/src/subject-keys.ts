import { randomBytes, randomUUID } from 'node:crypto';
import { aesGcmDecrypt, aesGcmEncrypt, NONCE_LEN, TAG_LEN } from './aes-gcm.js';
import { CryptoError } from './errors.js';
import type { SecretStore } from './secret-store.js';

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export interface SubjectKeyRecord {
  subjectId: string;
  keyId: string;
  kekId: string;
  /** nonce(12) | ciphertext(32) | tag(16); null po zniszczeniu */
  wrappedKey: Buffer | null;
  destroyedAt: Date | null;
}

export interface SubjectKeyRepo {
  get(subjectId: string): Promise<SubjectKeyRecord | undefined>;
  put(r: SubjectKeyRecord): Promise<void>;
  update(r: SubjectKeyRecord): Promise<void>;
  list(): Promise<SubjectKeyRecord[]>;
}

export class InMemorySubjectKeyRepo implements SubjectKeyRepo {
  private readonly rows = new Map<string, SubjectKeyRecord>();

  async get(subjectId: string) {
    const r = this.rows.get(subjectId);
    return r ? { ...r } : undefined;
  }
  async put(r: SubjectKeyRecord) {
    this.rows.set(r.subjectId, { ...r });
  }
  async update(r: SubjectKeyRecord) {
    this.rows.set(r.subjectId, { ...r });
  }
  async list() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
}

export interface ShredLogSink {
  record(e: { subjectId: string; keyId: string; destroyedAt: Date }): Promise<void>;
}

export interface SubjectKeysOptions {
  secrets: SecretStore;
  repo: SubjectKeyRepo;
  shredLog: ShredLogSink;
  logger: Logger;
  now: () => Date;
  kekId?: string;
}

const wrapAad = (subjectId: string, keyId: string) => Buffer.from(`${subjectId}|${keyId}`, 'utf8');

export class SubjectKeys {
  private kekId: string;

  constructor(private readonly o: SubjectKeysOptions) {
    this.kekId = o.kekId ?? 'kek-1';
  }

  private wrap(kek: Buffer, subjectId: string, keyId: string, dek: Buffer): Buffer {
    const { nonce, ciphertext, tag } = aesGcmEncrypt(kek, dek, wrapAad(subjectId, keyId));
    return Buffer.concat([nonce, ciphertext, tag]);
  }

  private unwrap(kek: Buffer, r: SubjectKeyRecord, wrapped: Buffer): Buffer {
    const nonce = wrapped.subarray(0, NONCE_LEN);
    const tag = wrapped.subarray(wrapped.length - TAG_LEN);
    const ct = wrapped.subarray(NONCE_LEN, wrapped.length - TAG_LEN);
    return aesGcmDecrypt(kek, nonce, ct, tag, wrapAad(r.subjectId, r.keyId));
  }

  private readonly creating = new Map<string, Promise<void>>();

  /** Serializuje tworzenie klucza per podmiot: równoległe wywołania nie nadpisują sobie DEK. */
  async getOrCreate(subjectId: string): Promise<{ keyId: string; dek: Buffer }> {
    for (;;) {
      const inflight = this.creating.get(subjectId);
      if (!inflight) break;
      await inflight.catch(() => undefined);
    }
    const p = this.createLocked(subjectId);
    const done = p.then(
      () => undefined,
      () => undefined,
    );
    this.creating.set(subjectId, done);
    try {
      return await p;
    } finally {
      if (this.creating.get(subjectId) === done) this.creating.delete(subjectId);
    }
  }

  private async createLocked(subjectId: string): Promise<{ keyId: string; dek: Buffer }> {
    const existing = await this.o.repo.get(subjectId);
    if (existing) return this.open(existing);
    const kek = await this.o.secrets.get(this.kekId);
    const dek = randomBytes(32);
    const keyId = randomUUID();
    let wrappedKey: Buffer;
    try {
      wrappedKey = this.wrap(kek, subjectId, keyId, dek);
    } finally {
      kek.fill(0);
    }
    await this.o.repo.put({ subjectId, keyId, kekId: this.kekId, wrappedKey, destroyedAt: null });
    this.o.logger.info('subject_key_created', { subjectId, keyId, kekId: this.kekId });
    return { keyId, dek };
  }

  async getDek(subjectId: string): Promise<{ keyId: string; dek: Buffer }> {
    const r = await this.o.repo.get(subjectId);
    if (!r) {
      throw new CryptoError(
        'KEY_NOT_FOUND',
        `Brak klucza dla podmiotu "${subjectId}".`,
        'Upewnij się, że dane tego podmiotu były zapisane (getOrCreate) lub zweryfikuj subject_id.',
      );
    }
    return this.open(r);
  }

  private async open(r: SubjectKeyRecord): Promise<{ keyId: string; dek: Buffer }> {
    if (r.destroyedAt !== null || r.wrappedKey === null) {
      throw new CryptoError(
        'SUBJECT_SHREDDED',
        `Klucz podmiotu "${r.subjectId}" został zniszczony (crypto-shredding).`,
        'Danych nie da się odzyskać. Jeśli to nieoczekiwane, sprawdź shred_log i procedurę retencji kopii zapasowych.',
      );
    }
    const kek = await this.o.secrets.get(r.kekId);
    try {
      return { keyId: r.keyId, dek: this.unwrap(kek, r, r.wrappedKey) };
    } finally {
      kek.fill(0);
    }
  }

  async shred(subjectId: string): Promise<void> {
    const r = await this.o.repo.get(subjectId);
    if (!r || r.destroyedAt !== null) return;
    const destroyedAt = this.o.now();
    await this.o.repo.update({ ...r, wrappedKey: null, destroyedAt });
    await this.o.shredLog.record({ subjectId, keyId: r.keyId, destroyedAt });
    this.o.logger.info('subject_key_shredded', { subjectId, keyId: r.keyId });
  }

  /** Rewrap DEK pod nowy KEK; dane i keyId bez zmian. */
  async rotateKek(newKekId: string): Promise<number> {
    const newKek = await this.o.secrets.get(newKekId);
    let n = 0;
    try {
      for (const listed of await this.o.repo.list()) {
        if (listed.destroyedAt !== null || listed.wrappedKey === null) continue;
        const oldKek = await this.o.secrets.get(listed.kekId);
        let dek: Buffer;
        try {
          dek = this.unwrap(oldKek, listed, listed.wrappedKey);
        } finally {
          oldKek.fill(0);
        }
        try {
          // Ponowny odczyt tuż przed zapisem: shred w trakcie rotacji nie może zostać cofnięty.
          const r = await this.o.repo.get(listed.subjectId);
          if (!r || r.destroyedAt !== null || r.wrappedKey === null || r.keyId !== listed.keyId) continue;
          await this.o.repo.update({ ...r, kekId: newKekId, wrappedKey: this.wrap(newKek, r.subjectId, r.keyId, dek) });
          n++;
        } finally {
          dek.fill(0);
        }
      }
    } finally {
      newKek.fill(0);
    }
    this.kekId = newKekId;
    this.o.logger.info('kek_rotated', { kekId: newKekId, rewrapped: n });
    return n;
  }
}
