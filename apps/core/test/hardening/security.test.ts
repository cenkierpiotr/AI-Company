import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { isStrictPath, parseCorsOrigins, rateLimitFromEnv } from '../../src/http/security.js';

const checks = { postgres: async () => undefined, nats: async () => undefined };

describe('CORS', () => {
  it('parsuje listę originów i odrzuca wildcard', () => {
    expect(parseCorsOrigins(' https://a.pl/, *,https://b.pl ')).toEqual(['https://a.pl', 'https://b.pl']);
    expect(parseCorsOrigins(undefined)).toEqual([]);
  });
  it('domyślnie nie nadaje nagłówków i blokuje preflight obcego origin', async () => {
    const app = buildApp({ checks });
    const r = await app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'https://evil.pl' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    const pf = await app.inject({ method: 'OPTIONS', url: '/healthz', headers: { origin: 'https://evil.pl', 'access-control-request-method': 'POST' } });
    expect(pf.statusCode).toBe(403);
  });
  it('dozwolony origin dostaje nagłówki i 204 na preflight', async () => {
    const app = buildApp({ checks, cors: { origins: ['https://app.pl'] } });
    const r = await app.inject({ method: 'GET', url: '/healthz', headers: { origin: 'https://app.pl' } });
    expect(r.headers['access-control-allow-origin']).toBe('https://app.pl');
    const pf = await app.inject({ method: 'OPTIONS', url: '/healthz', headers: { origin: 'https://app.pl', 'access-control-request-method': 'POST' } });
    expect(pf.statusCode).toBe(204);
    expect(pf.headers['access-control-allow-methods']).toContain('POST');
  });
});

describe('rate limit', () => {
  const mk = (t: { v: number }, max = 3, strictMax = 1) =>
    buildApp({
      checks,
      rateLimit: { windowMs: 1000, max, strictMax, isStrict: isStrictPath, nowMs: () => t.v, exempt: ['/healthz'] },
      register: (a) => {
        a.get('/x', async () => ({ ok: true }));
        a.post('/api/v1/auth/login', async () => ({ ok: true }));
      },
    });
  it('globalny limit zwraca 429 z Retry-After i odnawia się po oknie', async () => {
    const t = { v: 0 };
    const app = mk(t);
    for (let i = 0; i < 3; i++) expect((await app.inject({ method: 'GET', url: '/x' })).statusCode).toBe(200);
    const r = await app.inject({ method: 'GET', url: '/x' });
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBeDefined();
    t.v = 1001;
    expect((await app.inject({ method: 'GET', url: '/x' })).statusCode).toBe(200);
  });
  it('trasy auth mają ostrzejszy limit, healthz jest zwolniony', async () => {
    const app = mk({ v: 0 });
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/login' })).statusCode).toBe(429);
    for (let i = 0; i < 10; i++) expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
  });
  it('ENV konfiguruje limity, off wyłącza, śmieci dają domyślne', () => {
    const c = rateLimitFromEnv({ ACOS_RATE_LIMIT_MAX: '5', ACOS_RATE_LIMIT_STRICT_MAX: 'x' }, () => 0);
    expect(c).toMatchObject({ max: 5, strictMax: 30, windowMs: 60000 });
    expect(rateLimitFromEnv({ ACOS_RATE_LIMIT: 'off' }, () => 0)).toBeUndefined();
    expect(isStrictPath('/v1/channels/sms/callback/x')).toBe(true);
    expect(isStrictPath('/api/v1/inbox')).toBe(false);
  });
});
