import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildCsp, registerSecurityHeaders } from '../../src/web/security-headers.js';

describe('buildCsp', () => {
  const csp = buildCsp('abc123');
  it('default-src self, bez unsafe-inline i unsafe-eval, bez zewnętrznych źródeł', () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toMatch(/https?:\/\//);
    expect(csp).toContain("script-src 'self' 'nonce-abc123'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });
});

describe('registerSecurityHeaders', () => {
  async function get(url: string, secure = true) {
    const app = Fastify({ logger: false });
    registerSecurityHeaders(app, { secure });
    app.get('/healthz', async () => ({ ok: true }));
    app.get('/api/v1/x', async () => ({ ok: true }));
    return app.inject({ url });
  }

  it('ustawia komplet nagłówków bezpieczeństwa', async () => {
    const h = (await get('/healthz')).headers;
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('no-referrer');
    expect(h['cross-origin-opener-policy']).toBe('same-origin');
    expect(h['permissions-policy']).toContain('camera=()');
    expect(h['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['content-security-policy']).toContain("default-src 'none'");
  });

  it('API ma Cache-Control: no-store', async () => {
    expect((await get('/api/v1/x')).headers['cache-control']).toBe('no-store');
  });

  it('HSTS tylko przy secure', async () => {
    expect((await get('/healthz', false)).headers['strict-transport-security']).toBeUndefined();
  });
});
