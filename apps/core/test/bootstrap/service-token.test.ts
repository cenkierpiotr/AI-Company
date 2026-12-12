import { describe, expect, it } from 'vitest';
import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import type { AuditEntry } from '@acos/contracts';
import { API_TOKEN_KEY_NAME, TokenService } from '../../src/auth/tokens.js';
import { ensureSecretKey } from '../../src/audit/ensure-key.js';
import { issueServiceToken } from '../../src/bootstrap/service-token.js';

const AGENT = '11111111-1111-4111-8111-111111111111';

async function setup(status: string | null) {
  const secrets = new InMemorySecretStore();
  await ensureSecretKey(secrets, API_TOKEN_KEY_NAME);
  const clock = new FakeClock(new Date('2026-12-07T10:00:00Z'));
  const tokens = new TokenService({ secrets, clock });
  const entries: AuditEntry[] = [];
  const pool = { query: async () => ({ rows: status === null ? [] : [{ status }] }) };
  return { tokens, entries, deps: { pool, tokens, audit: { append: async (e: AuditEntry) => void entries.push(e) } } };
}

describe('issueServiceToken', () => {
  it('wydaje token, ktory TokenService.verify rozpoznaje jako tozsamosc serwisowa, i audytuje jti', async () => {
    const { deps, tokens, entries } = await setup('active');
    const t = await issueServiceToken(deps, { agentId: AGENT, ttlSec: 3600, systemActorId: 'sys' });
    expect(await tokens.verify(t)).toEqual({ kind: 'service', agentId: AGENT });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe('auth.service_token_issued');
    expect(typeof entries[0]?.meta?.['jti']).toBe('string');
    expect(JSON.stringify(entries)).not.toContain(t);
  });

  it('odmawia dla nieistniejacego lub nieaktywnego agenta', async () => {
    await expect(issueServiceToken((await setup(null)).deps, { agentId: AGENT, ttlSec: 3600, systemActorId: 's' })).rejects.toThrow(/nie istnieje/);
    await expect(issueServiceToken((await setup('inactive')).deps, { agentId: AGENT, ttlSec: 3600, systemActorId: 's' })).rejects.toThrow(/active/);
  });

  it('odrzuca zbyt krotki TTL', async () => {
    await expect(issueServiceToken((await setup('active')).deps, { agentId: AGENT, ttlSec: 5, systemActorId: 's' })).rejects.toThrow(/TTL/);
  });
});
