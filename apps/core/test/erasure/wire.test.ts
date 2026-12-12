import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { InMemoryErasureRefusalStore, registerErasureRoutes, wireErasure } from '../../src/erasure/index.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const clock = new FakeClock(new Date('2026-12-07T10:00:00Z'));
const body = {
  subject_ref: 'subj-1',
  data_category: 'payroll.timesheets',
  retention_class: 'payroll',
  retention_start: '2026-01-01T00:00:00.000Z',
  reason: 'Obowiązek przechowywania dokumentacji płacowej (art. 17 ust. 3 lit. b RODO).',
};
const db = { query: async () => ({ rows: [] }) } as never;

function mk(env: Record<string, string>, role: 'admin' | 'viewer' | null) {
  const store = new InMemoryErasureRefusalStore();
  const w = wireErasure({ db, clock, env, store });
  const app = buildApp({
    checks: { postgres: async () => undefined, nats: async () => undefined },
    register: (a) => {
      if (w) registerErasureRoutes(a, { service: w.service, authenticate: async () => (role ? { id: ADMIN, role } : undefined) });
    },
  });
  return { w, app, store };
}

describe('wire rejestru odmów art. 17 (ACOS_ERASURE_REGISTRY_ENABLED)', () => {
  it('domyślnie włączony (brak zmiennej): serwis i trasy działają', async () => {
    const s = mk({}, 'admin');
    expect(s.w).toBeDefined();
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body })).statusCode).toBe(200);
  });
  it('jawny opt-out (0, false): brak serwisu i brak tras (404)', async () => {
    for (const v of ['0', 'false', 'OFF']) {
      const s = mk({ ACOS_ERASURE_REGISTRY_ENABLED: v }, 'admin');
      expect(s.w).toBeUndefined();
      expect((await s.app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body })).statusCode).toBe(404);
    }
    const s = mk({ ACOS_ERASURE_REGISTRY_ENABLED: '0' }, 'admin');
    expect(s.w).toBeUndefined();
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body })).statusCode).toBe(404);
  });
  it('flaga włączona: odmowa trafia do rejestru, a lista ją zwraca', async () => {
    const s = mk({ ACOS_ERASURE_REGISTRY_ENABLED: '1' }, 'admin');
    const r = await s.app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body });
    expect(r.statusCode).toBe(200);
    expect(r.json().allowed).toBe(false);
    expect(s.store.rows).toHaveLength(1);
    const l = await s.app.inject({ method: 'GET', url: '/api/v1/erasure/refusals?subject_ref=subj-1' });
    expect(l.json().refusals).toHaveLength(1);
  });
  it('klasa bez minimum ustawowego: allowed=true i brak wpisu', async () => {
    const s = mk({ ACOS_ERASURE_REGISTRY_ENABLED: '1' }, 'admin');
    const r = await s.app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: { ...body, retention_class: 'brak-takiej' } });
    expect(r.json()).toEqual({ allowed: true });
    expect(s.store.rows).toHaveLength(0);
  });
  it('401 bez uwierzytelnienia, 403 dla nie-admina', async () => {
    const env = { ACOS_ERASURE_REGISTRY_ENABLED: '1' };
    expect((await mk(env, null).app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body })).statusCode).toBe(401);
    expect((await mk(env, 'viewer').app.inject({ method: 'POST', url: '/api/v1/erasure/evaluate', payload: body })).statusCode).toBe(403);
  });
});
