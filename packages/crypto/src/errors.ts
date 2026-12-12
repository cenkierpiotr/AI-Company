export type CryptoErrorCode =
  | 'SUBJECT_SHREDDED'
  | 'KEY_NOT_FOUND'
  | 'DECRYPT_FAILED'
  | 'SECRET_NOT_FOUND'
  | 'INVALID_INPUT';

/** Actionable Error: `action` mówi operatorowi, co zrobić dalej. */
export class CryptoError extends Error {
  readonly code: CryptoErrorCode;
  readonly action: string;

  constructor(code: CryptoErrorCode, message: string, action: string) {
    super(message);
    this.name = 'CryptoError';
    this.code = code;
    this.action = action;
  }
}
