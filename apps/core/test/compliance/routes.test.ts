import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryComplianceRepos, registerComplianceAdminRoutes } from '../../src/compliance/routes.js';
import type { AdminIdentity } from '../../src/safety/routes.js';

const admin: AdminIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
const viewer: AdminIdentity = { id: '22222222-2222-4222-8222-222222222222', role: 'viewer' };

function build(who: AdminIdentity | undefined) {
  const app = Fastify();
  const repos = new InMemoryComplianceRepos();
  const audit = new FakeAuditSink();
  registerComplianceAdminRoutes(app, { repos, audit, authenticate: async () => who });
  return { app, repos, audit };
}

const system = (over: Record<string, unknown> = {}) => ({
  name: 'Szkice korespondencji',
  version: 1,
  purpose: 'Przygotowywanie szkiców odpowiedzi na pisma',
  risk_class: 'minimal',
  provider: 'gemini',
  ...over,
});

describe('CRUD ai_systems (tylko admin)', () => {
  it('401 bez uwierzytelnienia, 403 dla viewera', async () => {
    const no = build(undefined);
    expect((await no.app.inject({ method: 'GET', url: '/api/v1/compliance/systems' })).statusCode).toBe(401);
    const ro = build(viewer);
    const res = await ro.app.inject({ method: 'GET', url: '/api/v1/compliance/systems' });
    expect(res.statusCode).toBe(403);
  });

  it('admin tworzy i listuje pozycje rejestru', async () => {
    const { app, repos } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system() });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ name: 'Szkice korespondencji', risk_class: 'minimal' });
    const list = await app.inject({ method: 'GET', url: '/api/v1/compliance/systems' });
    expect(list.statusCode).toBe(200);
    expect(list.json().systems).toHaveLength(1);
    expect(repos.systems.rows()).toHaveLength(1);
  });

  it('odrzuca nieznane klasy ryzyka i brak pola (VALIDATION_FAILED)', async () => {
    const { app, repos } = build(admin);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system({ risk_class: 'mega' }) });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('VALIDATION_FAILED');
    const missing = await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system({ purpose: undefined }) });
    expect(missing.statusCode).toBe(400);
    expect(repos.systems.rows()).toHaveLength(0);
  });

  it('aktualizuje pozycję po id, 404 dla nieznanego id', async () => {
    const { app } = build(admin);
    const created = (await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system() })).json();
    const upd = await app.inject({
      method: 'PATCH', url: `/api/v1/compliance/systems/${created.id}`,
      payload: { purpose: 'Zmieniony cel', version: 2 },
    });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().purpose).toBe('Zmieniony cel');
    expect(upd.json().version).toBe(2);
    const nf = await app.inject({ method: 'PATCH', url: '/api/v1/compliance/systems/99999999-9999-4999-8999-999999999999', payload: { purpose: 'x' } });
    expect(nf.statusCode).toBe(404);
  });
});

describe('CRUD ropa_entries i processors', () => {
  it('admin tworzy wpis ROPA i pozycję dostawcy z DPA', async () => {
    const { app } = build(admin);
    const sys = (await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system() })).json();
    const ropa = await app.inject({
      method: 'POST', url: '/api/v1/compliance/ropa',
      payload: {
        system_id: sys.id,
        purpose: 'Szkice odpowiedzi na korespondencję',
        categories: ['dane identyfikacyjne'],
        legal_basis: 'art. 6 ust. 1 lit. b',
        retention: 'do końca obsługi sprawy',
        processors: [],
      },
    });
    expect(ropa.statusCode).toBe(201);
    const proc = await app.inject({
      method: 'POST', url: '/api/v1/compliance/processors',
      payload: { name: 'Gemini', dpa_signed_at: null, country: 'US', scope: 'llm' },
    });
    expect(proc.statusCode).toBe(201);
    expect(proc.json().dpa_signed_at).toBeNull();
  });

  it('aktywny agent wymaga wpisu w ai_systems (powiązanie z aktywacją)', async () => {
    const { app, repos } = build(admin);
    const res = await app.inject({
      method: 'POST', url: '/api/v1/compliance/agents/22222222-2222-4222-8222-222222222222/link',
      payload: { system_id: null },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('AI_SYSTEM_NOT_REGISTERED');
    expect(repos.agentLinks.size).toBe(0);
  });
});

describe('eksport ROPA do CSV', () => {
  it('GET zwraca text/csv z separatorem średnika i nagłówkiem kolumn', async () => {
    const { app, repos } = build(admin);
    const sys = (await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system() })).json();
    await repos.ropa.create({
      systemId: sys.id,
      purpose: 'Szkice odpowiedzi',
      categories: ['dane identyfikacyjne'],
      legalBasis: 'art. 6 ust. 1 lit. b',
      retention: '12 miesięcy',
      processors: ['Dostawca LLM'],
    });
    const res = await app.inject({ method: 'GET', url: '/api/v1/compliance/ropa.csv' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    const csv = res.body;
    expect(csv.split('\n')[0]).toBe('id;system_id;cel_przetwarzania;kategorie_danych;podstawa_prawna;retencja;procesorzy;aktualizacja');
    expect(csv).toContain('Szkice odpowiedzi');
    // pusta lista ROPA też zwraca nagłówek
    const empty = build(admin);
    const r2 = await empty.app.inject({ method: 'GET', url: '/api/v1/compliance/ropa.csv' });
    expect(r2.statusCode).toBe(200);
    expect(r2.body.split('\n')[0]).toContain('cel_przetwarzania');
  });

  it('eksport wymaga roli admin', async () => {
    const ro = build(viewer);
    expect((await ro.app.inject({ method: 'GET', url: '/api/v1/compliance/ropa.csv' })).statusCode).toBe(403);
  });
});

describe('audyt operacji compliance', () => {
  it('każda zmiana rejestru zostaje zapisana w audytie bez treści pól', async () => {
    const { app, audit } = build(admin);
    const res = await app.inject({ method: 'POST', url: '/api/v1/compliance/systems', payload: system() });
    expect(res.statusCode).toBe(201);
    const entry = audit.entries.find((e) => e.action === 'compliance.system_created');
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain('Szkice korespondencji');
    expect(JSON.stringify(entry)).not.toMatch(/purpose/i);
  });
});
