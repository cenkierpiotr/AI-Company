// M5-T01: interfejs magazynu blobow. Aplikacja nigdy nie rozmawia z klientem MinIO/S3 bezposrednio.

export type StorageErrorCode =
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'RETENTION_LOCKED'
  | 'INTEGRITY_FAILED'
  | 'SUBJECT_SHREDDED';

/** Actionable Error: `action` mowi operatorowi, co zrobic dalej. */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly action: string;

  constructor(code: StorageErrorCode, message: string, action: string) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
    this.action = action;
  }
}

export interface BlobMeta {
  /** Podmiot danych (osoba): DEK bloba jest opakowany jej kluczem, shred niszczy dostep. */
  subjectId?: string;
  /** Do tej daty usuniecie jest zablokowane. */
  retentionUntil?: Date;
  contentType?: string;
}

export interface BlobHead {
  key: string;
  /** SHA-256 jawnej tresci (hex). */
  sha256: string;
  size: number;
  retentionUntil: Date | null;
  legalHold: boolean;
  subjectId: string | null;
  shredded: boolean;
  createdAt: Date;
}

export interface BlobStore {
  put(key: string, bytes: Buffer, meta: BlobMeta): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  head(key: string): Promise<BlobHead | undefined>;
  setLegalHold(key: string, hold: boolean): Promise<void>;
  list(prefix: string): Promise<string[]>;
}
