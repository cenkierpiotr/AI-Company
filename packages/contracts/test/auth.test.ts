import { describe, expect, it } from 'vitest';
import { LoginRequestSchema, SessionInfoSchema, roleAtLeast } from '../src/index.js';

describe('kontrakty auth', () => {
  it('LoginRequest odrzuca puste pola i nadmiarowe klucze', () => {
    expect(LoginRequestSchema.safeParse({ login: 'a', password: 'b' }).success).toBe(true);
    expect(LoginRequestSchema.safeParse({ login: '', password: 'b' }).success).toBe(false);
    expect(LoginRequestSchema.safeParse({ login: 'a', password: 'b', x: 1 }).success).toBe(false);
  });

  it('SessionInfo wymaga roli z katalogu', () => {
    const base = {
      account_id: '11111111-1111-4111-8111-111111111111', person_id: 'p', login: 'a',
      role: 'admin', csrf_token: 'c', expires_at: '2026-11-30T18:00:00.000Z',
    };
    expect(SessionInfoSchema.safeParse(base).success).toBe(true);
    expect(SessionInfoSchema.safeParse({ ...base, role: 'root' }).success).toBe(false);
  });

  it('roleAtLeast', () => {
    expect(roleAtLeast('approver', 'viewer')).toBe(true);
    expect(roleAtLeast('viewer', 'admin')).toBe(false);
  });
});
