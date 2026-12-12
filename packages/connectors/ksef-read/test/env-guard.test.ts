import { describe, expect, it } from 'vitest';
import { assertKsefTestEnv } from '../src/env-guard.js';

describe('F-17: jawna flaga KSEF_ENV', () => {
  it('akceptuje test i demo', () => {
    expect(() => assertKsefTestEnv({ KSEF_ENV: 'test' })).not.toThrow();
    expect(() => assertKsefTestEnv({ KSEF_ENV: 'demo' })).not.toThrow();
  });
  it('odrzuca brak flagi, prod i host z "test" bez flagi', () => {
    expect(() => assertKsefTestEnv({})).toThrow(/KSEF_ENV/);
    expect(() => assertKsefTestEnv({ KSEF_ENV: 'prod', KSEF_BASE_URL: 'https://test.evil' })).toThrow();
  });
});
