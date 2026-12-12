import { InMemorySecretStore } from '@acos/crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { createAuthenticator } from '../../src/auth/authenticate.js';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator, canonicalActorId, type HumanIdentity } from '../../src/auth/tokens.js';
import { ADMIN_ID, PASSWORD, VIEWER_ID, cookieFrom, makeAuth } from './helpers.js';

async function setup() {
  const base = await makeAuth();
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  const tokens = new TokenService({ secrets, clock: base.clock });
  const authenticate = createAuthenticator({
    bearer: bearerAuthenticator(tokens),
    sessions: base.sessions,
    accounts: base.accounts,
    secureCookies: true,
  });
  const app = Fastify({ logger: false });
  app.get('/r', async (req) => ({ who: (await authenticate(req)) ?? null }));
  app.post('/r', async (req) => ({ who: (await authenticate(req)) ?? null }));
  const res = await base.app.inject({
    method: 'POST', url: '/api/v1/auth/login', payload: { login: 'admin', password: PASSWORD },
  });
  return { ...base, tokens, app, cookie: cookieFrom(res), csrf: res.json().csrf_token as string };
}

describe('createAuthenticator (bearer + sesja)', () => {
  it('cookie sesji daje tożsamość człowieka z rolą z konta', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({ url: '/r', headers: { cookie } });
    expect(res.json().who).toMatchObject({ kind: 'human', role: 'admin', accountId: ADMIN_ID, login: 'admin' });
  });

  it('Bearer nadal działa', async () => {
    const { app, tokens } = await setup();
    const t = await tokens.sign({ person_id: `p-${VIEWER_ID}`, role: 'viewer' }, 60);
    const res = await app.inject({ url: '/r', headers: { authorization: `Bearer ${t}` } });
    expect(res.json().who).toEqual({ kind: 'human', personId: `p-${VIEWER_ID}`, role: 'viewer', accountId: VIEWER_ID, login: 'viewer' });
  });

  it('F-12: Bearer i cookie dają ten sam kanoniczny identyfikator osoby', async () => {
    const { app, tokens, cookie } = await setup();
    const t = await tokens.sign({ person_id: `p-${ADMIN_ID}`, role: 'admin' }, 60);
    const b = (await app.inject({ url: '/r', headers: { authorization: `Bearer ${t}` } })).json().who;
    const c = (await app.inject({ url: '/r', headers: { cookie } })).json().who;
    expect(canonicalActorId(b as HumanIdentity)).toBe(canonicalActorId(c as HumanIdentity));
    expect(canonicalActorId(b as HumanIdentity)).toBe(ADMIN_ID);
  });

  it('F-09: Bearer odrzucony po dezaktywacji konta, a rola pochodzi z konta', async () => {
    const { app, tokens, accounts } = await setup();
    const t = await tokens.sign({ person_id: `p-${VIEWER_ID}`, role: 'admin' }, 600);
    const h = { authorization: `Bearer ${t}` };
    expect((await app.inject({ url: '/r', headers: h })).json().who).toMatchObject({ role: 'viewer' });
    accounts.setActive(VIEWER_ID, false);
    expect((await app.inject({ url: '/r', headers: h })).json().who).toBeNull();
  });

  it('F-09: Bearer osoby bez konta jest odrzucony', async () => {
    const { app, tokens } = await setup();
    const t = await tokens.sign({ person_id: 'nieznana', role: 'admin' }, 60);
    expect((await app.inject({ url: '/r', headers: { authorization: `Bearer ${t}` } })).json().who).toBeNull();
  });

  it('metoda zmieniająca stan z cookie wymaga poprawnego X-CSRF-Token', async () => {
    const { app, cookie, csrf } = await setup();
    const bad = await app.inject({ method: 'POST', url: '/r', headers: { cookie }, payload: {} });
    expect(bad.json().who).toBeNull();
    const wrong = await app.inject({ method: 'POST', url: '/r', headers: { cookie, 'x-csrf-token': 'x' }, payload: {} });
    expect(wrong.json().who).toBeNull();
    const ok = await app.inject({ method: 'POST', url: '/r', headers: { cookie, 'x-csrf-token': csrf }, payload: {} });
    expect(ok.json().who).toMatchObject({ role: 'admin' });
  });

  it('Bearer na POST nie wymaga CSRF', async () => {
    const { app, tokens } = await setup();
    const t = await tokens.sign({ agent_id: 'a-1' }, 60);
    const res = await app.inject({ method: 'POST', url: '/r', headers: { authorization: `Bearer ${t}` }, payload: {} });
    expect(res.json().who).toEqual({ kind: 'service', agentId: 'a-1' });
  });

  it('brak poświadczeń daje undefined', async () => {
    const { app } = await setup();
    expect((await app.inject({ url: '/r' })).json().who).toBeNull();
  });
});
