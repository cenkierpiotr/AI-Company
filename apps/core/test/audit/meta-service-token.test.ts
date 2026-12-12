import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';

describe('audit meta: token serwisowy', () => {
  it('akceptuje jti i ttl_sec (identyfikatory techniczne, nie PII)', () => {
    expect(validateMeta({ target_id: 'a1', jti: 'abc-123', ttl_sec: 3600, kind: 'service_token' })).toMatchObject({ jti: 'abc-123', ttl_sec: 3600 });
  });
});
