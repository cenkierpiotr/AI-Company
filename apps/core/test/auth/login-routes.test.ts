import { describe, expect, it } from 'vitest';
import { ADMIN_ID, PASSWORD, cookieFrom, makeAuth } from './helpers.js';

const login = (app: Awaited<ReturnType<typeof makeAuth>>['app'], body: unknown) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: body as object });

describe('POST /api/v1/auth/login', () => {
  it('loguje, ustawia bezpieczne cookie i zwraca informacje o sesji bez hasła', async () => {
    const { app, audit } = await makeAuth();
    const res = await login(app, { login: 'admin', password: PASSWORD });
    expect(res.statusCode).toBe(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^__Host-acos_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain');
    const body = res.json();
    expect(body).toMatchObject({ account_id: ADMIN_ID, login: 'admin', role: 'admin' });
    expect(body.csrf_token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify(body)).not.toContain(PASSWORD);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(audit.entries[0]).toMatchObject({ action: 'auth.login', actor: { kind: 'human', id: ADMIN_ID } });
  });

  it('bez Secure gdy secureCookies=false (dev po http), bez prefiksu __Host-', async () => {
    const { app } = await makeAuth({ secure: false });
    const res = await login(app, { login: 'admin', password: PASSWORD });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^acos_session=/);
    expect(cookie).not.toContain('Secure');
  });

  it('błędne hasło, nieznany login i konto nieaktywne dają identyczny 401', async () => {
    const { app } = await makeAuth();
    const a = await login(app, { login: 'admin', password: 'zle-haslo' });
    const b = await login(app, { login: 'nikt', password: PASSWORD });
    const c = await login(app, { login: 'zablokowany', password: PASSWORD });
    for (const r of [a, b, c]) {
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('UNAUTHENTICATED');
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    expect(a.json().message).toBe(b.json().message);
    expect(b.json().message).toBe(c.json().message);
  });

  it('audytuje nieudane logowanie bez loginu i hasła w meta', async () => {
    const { app, audit } = await makeAuth();
    await login(app, { login: 'nikt', password: 'zle-haslo' });
    const e = audit.entries[0];
    expect(e?.action).toBe('auth.login_failed');
    expect(JSON.stringify(e)).not.toContain('nikt');
    expect(JSON.stringify(e)).not.toContain('zle-haslo');
  });

  it('waliduje wejście (VALIDATION_FAILED, 400)', async () => {
    const { app } = await makeAuth();
    const res = await login(app, { login: '', extra: 1 });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_FAILED');
  });

  it('po 5 błędnych próbach blokuje (429) nawet poprawne hasło, a po oknie odblokowuje', async () => {
    const { app, clock } = await makeAuth();
    for (let i = 0; i < 5; i++) await login(app, { login: 'admin', password: 'zle-haslo' });
    const blocked = await login(app, { login: 'admin', password: PASSWORD });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();
    clock.advance(16 * 60_000);
    const ok = await login(app, { login: 'admin', password: PASSWORD });
    expect(ok.statusCode).toBe(200);
  });
});

describe('throttle per IP (F-14)', () => {
  it('po 20 błędach z jednego IP blokuje także inne loginy', async () => {
    const { app } = await makeAuth();
    for (let i = 0; i < 20; i++) await login(app, { login: `u${i}`, password: 'zle-haslo' });
    const blocked = await login(app, { login: 'viewer', password: PASSWORD });
    expect(blocked.statusCode).toBe(429);
  });
});

describe('GET /api/v1/auth/me i POST /api/v1/auth/logout', () => {
  it('me zwraca sesję dla cookie, 401 bez cookie', async () => {
    const { app } = await makeAuth();
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me' })).statusCode).toBe(401);
    const res = await login(app, { login: 'viewer', password: PASSWORD });
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: cookieFrom(res) } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ login: 'viewer', role: 'viewer' });
  });

  it('wylogowanie wymaga CSRF, unieważnia sesję i czyści cookie', async () => {
    const { app, audit } = await makeAuth();
    const res = await login(app, { login: 'admin', password: PASSWORD });
    const cookie = cookieFrom(res);
    const csrf = res.json().csrf_token as string;
    const noCsrf = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie } });
    expect(noCsrf.statusCode).toBe(403);
    const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { cookie, 'x-csrf-token': csrf } });
    expect(out.statusCode).toBe(204);
    expect(String(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(401);
    expect(audit.entries.map((e) => e.action)).toContain('auth.logout');
  });

  it('sesja przestaje działać po dezaktywacji konta', async () => {
    const { app, accounts } = await makeAuth();
    const res = await login(app, { login: 'viewer', password: PASSWORD });
    accounts.setActive('22222222-2222-4222-8222-222222222222', false);
    const me = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: cookieFrom(res) } });
    expect(me.statusCode).toBe(401);
  });
});
