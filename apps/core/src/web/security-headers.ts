import type { FastifyInstance } from 'fastify';

// CSP dla stron UI: nonce per żądanie (generuje core), brak unsafe-inline/eval i zewnętrznych źródeł.
export function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export function baseSecurityHeaders(secure: boolean): Record<string, string> {
  const h: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': API_CSP,
  };
  if (secure) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  return h;
}

// Nagłówki na każdej odpowiedzi core. registerWeb nadpisuje CSP dla stron (z nonce).
export function registerSecurityHeaders(app: FastifyInstance, opts: { secure: boolean }): void {
  const base = baseSecurityHeaders(opts.secure);
  app.addHook('onRequest', async (req, reply) => {
    void reply.headers(base);
    if (req.url.startsWith('/api')) void reply.header('Cache-Control', 'no-store');
  });
}
