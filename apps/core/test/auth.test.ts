import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../src/auth/tokens.js';

async function setup() {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  return { secrets, clock, svc: new TokenService({ secrets, clock }) };
}

describe('TokenService (Bearer HS256)', () => {
  it('podpisuje i weryfikuje tożsamość człowieka', async () => {
    const { svc } = await setup();
    const t = await svc.sign({ person_id: 'p-1', role: 'admin' }, 60);
    expect(await svc.verify(t)).toEqual({ kind: 'human', personId: 'p-1', role: 'admin' });
  });

  it('podpisuje i weryfikuje tożsamość serwisową agenta', async () => {
    const { svc } = await setup();
    const t = await svc.sign({ agent_id: 'a-1' }, 60);
    expect(await svc.verify(t)).toEqual({ kind: 'service', agentId: 'a-1' });
  });

  it('odrzuca token po wygaśnięciu', async () => {
    const { svc, clock } = await setup();
    const t = await svc.sign({ person_id: 'p-1', role: 'viewer' }, 60);
    clock.advance(61_000);
    expect(await svc.verify(t)).toBeUndefined();
  });

  it('odrzuca zmodyfikowany ładunek i zły podpis', async () => {
    const { svc } = await setup();
    const t = await svc.sign({ person_id: 'p-1', role: 'viewer' }, 60);
    const [h, , s] = t.split('.');
    const evil = Buffer.from(JSON.stringify({ person_id: 'p-1', role: 'admin', iat: 0, exp: 9_999_999_999 })).toString('base64url');
    expect(await svc.verify(`${h}.${evil}.${s}`)).toBeUndefined();
    expect(await svc.verify(`${t}x`)).toBeUndefined();
    expect(await svc.verify('śmieci')).toBeUndefined();
  });

  it('odrzuca alg none i inne niż HS256', async () => {
    const { svc } = await setup();
    const p = Buffer.from(JSON.stringify({ agent_id: 'a', iat: 0, exp: 9_999_999_999 })).toString('base64url');
    const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    expect(await svc.verify(`${none}.${p}.`)).toBeUndefined();
    const hs512 = Buffer.from(JSON.stringify({ alg: 'HS512', typ: 'JWT' })).toString('base64url');
    const sig = createHmac('sha256', Buffer.alloc(32, 7)).update(`${hs512}.${p}`).digest('base64url');
    expect(await svc.verify(`${hs512}.${p}.${sig}`)).toBeUndefined();
  });

  it('odrzuca token podpisany innym kluczem', async () => {
    const a = await setup();
    const other = new InMemorySecretStore();
    await other.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 9));
    const svc2 = new TokenService({ secrets: other, clock: a.clock });
    expect(await a.svc.verify(await svc2.sign({ agent_id: 'a' }, 60))).toBeUndefined();
  });

  it('bearerAuthenticator czyta nagłówek Authorization', async () => {
    const { svc } = await setup();
    const auth = bearerAuthenticator(svc);
    const t = await svc.sign({ person_id: 'p-1', role: 'approver' }, 60);
    expect(await auth({ headers: { authorization: `Bearer ${t}` } } as never)).toMatchObject({ role: 'approver' });
    expect(await auth({ headers: {} } as never)).toBeUndefined();
    expect(await auth({ headers: { authorization: `Basic ${t}` } } as never)).toBeUndefined();
  });

  it('token ma kid w naglowku i unikalny jti', async () => {
    const { svc } = await setup();
    const a = await svc.sign({ agent_id: 'a-1' }, 60);
    const b = await svc.sign({ agent_id: 'a-1' }, 60);
    const dec = (t: string, i: number) => JSON.parse(Buffer.from(t.split('.')[i]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(dec(a, 0)['kid']).toBe('k1');
    expect(typeof dec(a, 1)['jti']).toBe('string');
    expect(dec(a, 1)['jti']).not.toBe(dec(b, 1)['jti']);
  });

  it('odwolanie po jti odrzuca token; blad sprawdzenia odwolania = odrzucenie (fail-closed)', async () => {
    const { secrets, clock } = await setup();
    const revoked = new Set<string>();
    const svc = new TokenService({ secrets, clock, isRevoked: async (j) => revoked.has(j) });
    const t = await svc.sign({ agent_id: 'a-1' }, 60);
    expect(await svc.verify(t)).toBeDefined();
    revoked.add(JSON.parse(Buffer.from(t.split('.')[1]!, 'base64url').toString('utf8')).jti as string);
    expect(await svc.verify(t)).toBeUndefined();
    const broken = new TokenService({ secrets, clock, isRevoked: async () => { throw new Error('db'); } });
    expect(await broken.verify(await broken.sign({ agent_id: 'a-1' }, 60))).toBeUndefined();
  });

  it('rotacja: stary kid weryfikowany kluczem poprzednim, nieznany kid odrzucony', async () => {
    const { secrets, clock } = await setup();
    await secrets.set('api-token-hmac-key-v2', Buffer.alloc(32, 9));
    const oldSvc = new TokenService({ secrets, clock });
    const oldTok = await oldSvc.sign({ agent_id: 'a-1' }, 60);
    const nu = new TokenService({ secrets, clock, kid: 'k2', keyName: 'api-token-hmac-key-v2', previousKeys: { k1: API_TOKEN_KEY_NAME } });
    expect(await nu.verify(oldTok)).toEqual({ kind: 'service', agentId: 'a-1' });
    expect(await nu.verify(await nu.sign({ agent_id: 'a-2' }, 60))).toEqual({ kind: 'service', agentId: 'a-2' });
    const noPrev = new TokenService({ secrets, clock, kid: 'k2', keyName: 'api-token-hmac-key-v2' });
    expect(await noPrev.verify(oldTok)).toBeUndefined();
  });
});
