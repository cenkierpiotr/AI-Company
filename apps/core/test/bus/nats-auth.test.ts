import { describe, expect, it } from 'vitest';
import { natsAuthFromEnv } from '../../src/bus/nats-auth.js';

const read = (n: string): string => `secret:${n}`;

describe('natsAuthFromEnv', () => {
  it('bez NATS_USER: wspólny token (zgodność wsteczna)', () => {
    expect(natsAuthFromEnv({}, read)).toEqual({ token: 'secret:NATS_TOKEN_FILE' });
  });
  it('z NATS_USER: użytkownik z hasłem z pliku (ACL per usługa)', () => {
    expect(natsAuthFromEnv({ NATS_USER: 'core' }, read)).toEqual({ user: 'core', pass: 'secret:NATS_PASSWORD_FILE' });
  });
  it('pusty NATS_USER traktowany jak brak', () => {
    expect(natsAuthFromEnv({ NATS_USER: '  ' }, read)).toEqual({ token: 'secret:NATS_TOKEN_FILE' });
  });
});
