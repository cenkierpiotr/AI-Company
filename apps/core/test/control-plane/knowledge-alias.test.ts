import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { registerKbRoutes } from '../../src/kb/routes.js';
import { ProcessCatalog } from '../../src/control-plane/catalog.js';

describe('alias /knowledge/query', () => {
  const calls: { q: string; limit: number }[] = [];
  const app = Fastify();
  registerKbRoutes(app, {
    search: { search: async (q, o) => (calls.push({ q, limit: o.limit }), [{ chunk_id: 'c', article_id: 'a', title: 't', snippet: 's', score: 1, trust: 'trusted' as const }]) },
    authenticate: async (req) => (req.headers['x-test-user'] ? { personId: 'p1' } : undefined),
  });
  const auth = { 'x-test-user': '1' };
  it('POST {query} i GET zwracaja to samo co /kb/search; bez sesji 401; zle dane 400', async () => {
    const a = await app.inject({ method: 'POST', url: '/api/v1/knowledge/query', headers: auth, payload: { query: 'urlop', limit: 5 } });
    const b = await app.inject({ method: 'GET', url: '/api/v1/knowledge/query?q=urlop&limit=5', headers: auth });
    const c = await app.inject({ method: 'GET', url: '/api/v1/kb/search?q=urlop&limit=5', headers: auth });
    expect(a.json()).toEqual(c.json());
    expect(b.json()).toEqual(c.json());
    expect(calls.every((x) => x.q === 'urlop' && x.limit === 5)).toBe(true);
    expect((await app.inject({ method: 'POST', url: '/api/v1/knowledge/query', payload: { query: 'x' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/knowledge/query', headers: auth, payload: {} })).statusCode).toBe(400);
  });
});

describe('ProcessCatalog z processes/*.yaml', () => {
  it('laduje rzeczywiste procesy repo', () => {
    const c = ProcessCatalog.fromDir(resolve(__dirname, '../../../../processes'));
    expect(c.names()).toContain('collections');
    const e = c.get('collections');
    expect(e?.taskSteps.length).toBeGreaterThan(0);
    expect(e?.taskSteps[0]?.agentId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
