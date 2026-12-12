import { PASSWORD, cookieFrom, makeAuth } from '../auth/helpers.js';
import { describe, expect, it } from 'vitest';
import { registerWeb, type WebHandler } from '../../src/web/handler.js';

async function setup() {
  const base = await makeAuth();
  const seen: { csp?: string; url?: string }[] = [];
  const handler: WebHandler = async (req, res) => {
    seen.push({ csp: String(req.headers['content-security-policy'] ?? ''), url: req.url });
    res.statusCode = 200;
    res.setHeader('content-type', 'text/html');
    res.end('<html>ok</html>');
  };
  registerWeb(base.app, { handler, sessions: base.sessions, accounts: base.accounts, secureCookies: true });
  const res = await base.app.inject({
    method: 'POST', url: '/api/v1/auth/login', payload: { login: 'viewer', password: PASSWORD },
  });
  return { ...base, seen, cookie: cookieFrom(res) };
}

describe('registerWeb (Next w procesie core)', () => {
  it('strona chroniona bez sesji przekierowuje na /login', async () => {
    const { app, seen } = await setup();
    const res = await app.inject({ url: '/' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/login');
    expect(seen).toHaveLength(0);
  });

  it('/login i zasoby statyczne są publiczne', async () => {
    const { app } = await setup();
    expect((await app.inject({ url: '/login' })).statusCode).toBe(200);
    expect((await app.inject({ url: '/_next/static/x.js' })).statusCode).toBe(200);
  });

  it('z sesją przekazuje żądanie do handlera', async () => {
    const { app, cookie, seen } = await setup();
    const res = await app.inject({ url: '/', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('<html>ok</html>');
    expect(seen).toHaveLength(1);
  });

  it('CSP z nonce, unikalnym per żądanie, trafia do odpowiedzi i do handlera', async () => {
    const { app, cookie, seen } = await setup();
    const a = await app.inject({ url: '/', headers: { cookie } });
    const b = await app.inject({ url: '/', headers: { cookie } });
    const cspA = String(a.headers['content-security-policy']);
    const cspB = String(b.headers['content-security-policy']);
    expect(cspA).toContain("default-src 'self'");
    expect(cspA).not.toContain('unsafe-inline');
    expect(cspA).not.toBe(cspB);
    expect(seen[0]?.csp).toBe(cspA);
    expect(a.headers['x-content-type-options']).toBe('nosniff');
    expect(a.headers['cache-control']).toBe('no-store');
  });

  it('nie przechwytuje /api ani /healthz (nieznane /api daje 404 JSON)', async () => {
    const { app, seen } = await setup();
    const res = await app.inject({ url: '/api/v1/nie-ma' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('NOT_FOUND');
    expect(seen).toHaveLength(0);
  });

  it('zalogowany użytkownik wchodzący na /login trafia na /', async () => {
    const { app, cookie } = await setup();
    const res = await app.inject({ url: '/login', headers: { cookie } });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/');
  });
});
