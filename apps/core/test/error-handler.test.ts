import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// Audyt M6-T01, F-04: nieobsluzony wyjatek nie moze ujawniac tresci bledu (np. z Postgresa) ani stosu.
const checks = { postgres: async () => {}, nats: async () => {} };

describe('globalny handler bledow', () => {
  it('500 zwraca generyczny Actionable Error bez tresci wyjatku', async () => {
    const app = buildApp({
      checks,
      register: (a) =>
        a.get('/boom', async () => {
          throw new Error('relation "pii_vault" column "secret_col" does not exist at /srv/app/x.ts');
        }),
    });
    const res = await app.inject({ method: 'GET', url: '/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toMatchObject({ code: 'INTERNAL' });
    expect(res.body).not.toContain('pii_vault');
    expect(res.body).not.toContain('/srv/app');
    expect(res.json().correlation_id).toBeTruthy();
  });

  it('niepoprawny JSON daje 400 VALIDATION_FAILED z generycznym komunikatem', async () => {
    const app = buildApp({ checks, register: (a) => a.post('/x', async () => ({ ok: true })) });
    const res = await app.inject({ method: 'POST', url: '/x', headers: { 'content-type': 'application/json' }, payload: '{"a":' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
