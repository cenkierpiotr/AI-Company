import { CryptoError } from '@acos/crypto';
import { ActionableErrorSchema } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { toActionableError } from '../src/repos/crypto-error.js';

describe('toActionableError', () => {
  it('SUBJECT_SHREDDED mapuje na NOT_FOUND z hintem z CryptoError', () => {
    const e = toActionableError(new CryptoError('SUBJECT_SHREDDED', 'zniszczony', 'sprawdź shred_log'), 'c-1');
    expect(ActionableErrorSchema.parse(e).code).toBe('NOT_FOUND');
    expect(e.correlation_id).toBe('c-1');
    expect(e.fix_hint).toContain('shred_log');
  });

  it('pozostałe kody mapują się zgodnie z tabelą', () => {
    const code = (c: ConstructorParameters<typeof CryptoError>[0]) =>
      toActionableError(new CryptoError(c, 'm', 'a'), 'c').code;
    expect(code('KEY_NOT_FOUND')).toBe('NOT_FOUND');
    expect(code('INVALID_INPUT')).toBe('VALIDATION_FAILED');
    expect(code('DECRYPT_FAILED')).toBe('INTERNAL');
    expect(code('SECRET_NOT_FOUND')).toBe('INTERNAL');
  });
});
