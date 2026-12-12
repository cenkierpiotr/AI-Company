import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /healthz', () => {
  it('zwraca 200 gdy Postgres i NATS odpowiadają', async () => {
    const app = buildApp({ checks: { postgres: async () => {}, nats: async () => {} } });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', postgres: 'ok', nats: 'ok' });
  });

  it('zwraca 503 i wskazuje niedziałającą zależność', async () => {
    const app = buildApp({
      checks: {
        postgres: async () => {
          throw new Error('down');
        },
        nats: async () => {},
      },
    });
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'degraded', postgres: 'fail', nats: 'ok' });
  });
});
