import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';

describe('validateMeta: ksztalt wartosci (PII)', () => {
  it('odrzuca numer telefonu, PESEL i IPv4 na kluczu nie-ID', () => {
    expect(() => validateMeta({ subject: '48600100200' })).toThrow(/PII/);
    expect(() => validateMeta({ subject: '44051401359' })).toThrow(/PII/);
    expect(() => validateMeta({ subject: '+48-600-100-200' })).toThrow(/PII/);
    expect(() => validateMeta({ source: '10.0.0.12' })).toThrow(/IP/);
  });
  it('dopuszcza UUID, klucze id, skroty i zwykle kody', () => {
    expect(validateMeta({ agent_id: '00000000-0000-4000-8000-000000000001', status: 'approved', count: 123456789012 })).toBeTruthy();
    expect(validateMeta({ ref_hash: '0123456789abcdef', sha256: 'a'.repeat(64), project_id: '123456789012' })).toBeTruthy();
    expect(validateMeta({ version: '1.2.3.4', reason_code: 'E_LIMIT_429' })).toBeTruthy();
  });
});
