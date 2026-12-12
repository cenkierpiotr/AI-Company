import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryEvalCorrectionStore, PromptChangeGate } from '../../src/canvas/eval-feedback.js';
import { registerEvalRoutes, type EvalRouteIdentity } from '../../src/canvas/eval-routes.js';
import { registerKbRoutes, type KbHitDto } from '../../src/kb/routes.js';

const admin: EvalRouteIdentity = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };

const mk = (who: EvalRouteIdentity | undefined, runRegression?: (passed: boolean) => boolean) => {
  const app = Fastify();
  const corrections = new InMemoryEvalCorrectionStore();
  const changes = new PromptChangeGate();
  registerEvalRoutes(app, {
    corrections,
    changes,
    authenticate: async () => who,
    ...(runRegression ? { runRegression: async () => ({ passed: runRegression(true) }) } : {}),
  });
  return { app, corrections, changes };
};

describe('trasy eval: korekty', () => {
  it('401 bez sesji i 403 dla viewera', async () => {
    expect((await mk(undefined).app.inject({ method: 'GET', url: '/api/v1/eval/corrections' })).statusCode).toBe(401);
    expect((await mk({ id: admin.id, role: 'viewer' }).app.inject({ method: 'GET', url: '/api/v1/eval/corrections' })).statusCode).toBe(403);
  });

  it('zwraca korekty w ksztalcie klienta (hashe, bez tresci)', async () => {
    const { app, corrections } = mk(admin);
    corrections.record({ entity: 'mail', before: 'a', after: 'b', reasonCode: 'tone' });
    const body = (await app.inject({ method: 'GET', url: '/api/v1/eval/corrections' })).json();
    expect(body.corrections).toHaveLength(1);
    expect(Object.keys(body.corrections[0]).sort()).toEqual(
      ['after_hash', 'before_hash', 'entity', 'id', 'reason_code', 'usable_for_eval'],
    );
    expect(JSON.stringify(body)).not.toContain('"a"');
  });
});

describe('trasy bramki zmian promptow', () => {
  it('lista w ksztalcie klienta', async () => {
    const { app, changes } = mk(admin);
    changes.propose({ promptId: 'p1', newHash: 'h', proposedBy: 'agent-1' });
    const body = (await app.inject({ method: 'GET', url: '/api/v1/prompt-changes' })).json();
    expect(body.changes[0]).toMatchObject({
      prompt_id: 'p1', new_hash: 'h', proposed_by: 'agent-1', status: 'proposed', regression_passed: null, approved_by: null,
    });
  });

  it('aktywacja bez regresji i zatwierdzenia daje 409, po obu kroków 200', async () => {
    const { app, changes } = mk(admin, () => true);
    const c = changes.propose({ promptId: 'p1', newHash: 'h', proposedBy: 'a' });
    const post = (a: string) => app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${c.id}/${a}` });
    expect((await post('activate')).statusCode).toBe(409);
    expect((await post('regression')).statusCode).toBe(200);
    expect((await post('activate')).statusCode).toBe(409); // brak zatwierdzenia
    expect((await post('approve')).json().approved_by).toBe(admin.id);
    const act = await post('activate');
    expect(act.statusCode).toBe(200);
    expect(act.json().status).toBe('active');
    expect(changes.activeHash('p1')).toBe('h');
  });

  it('nieudana regresja blokuje aktywacje', async () => {
    const { app, changes } = mk(admin, () => false);
    const c = changes.propose({ promptId: 'p1', newHash: 'h', proposedBy: 'a' });
    await app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${c.id}/regression` });
    await app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${c.id}/approve` });
    expect((await app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${c.id}/activate` })).statusCode).toBe(409);
    expect(changes.activeHash('p1')).toBeUndefined();
  });

  it('503 bez runnera regresji, 404 dla nieznanej zmiany, 400 dla zlego id', async () => {
    const { app, changes } = mk(admin);
    const c = changes.propose({ promptId: 'p1', newHash: 'h', proposedBy: 'a' });
    expect((await app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${c.id}/regression` })).statusCode).toBe(503);
    expect((await app.inject({ method: 'POST', url: '/api/v1/prompt-changes/22222222-2222-4222-8222-222222222222/approve' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/prompt-changes/xyz/approve' })).statusCode).toBe(400);
  });

  it('401 bez sesji dla akcji', async () => {
    const r = await mk(undefined).app.inject({ method: 'POST', url: '/api/v1/prompt-changes/22222222-2222-4222-8222-222222222222/activate' });
    expect(r.statusCode).toBe(401);
  });
});

describe('trasa kb/search', () => {
  const hit: KbHitDto = { chunk_id: 'c', article_id: 'a', title: 'T', snippet: 's', score: 0.5, trust: 'trusted' };
  const mkKb = (authed: boolean) => {
    const app = Fastify();
    const seen: { q?: string; limit?: number; personId?: string } = {};
    registerKbRoutes(app, {
      search: {
        search: async (q, o) => {
          Object.assign(seen, { q, limit: o.limit, personId: o.subject.personId });
          return [hit];
        },
      },
      authenticate: async () => (authed ? { personId: admin.id, teamIds: [] } : undefined),
    });
    return { app, seen };
  };

  it('401, 400 bez q, 200 z hits i przekazaniem podmiotu ACL', async () => {
    expect((await mkKb(false).app.inject({ method: 'GET', url: '/api/v1/kb/search?q=x' })).statusCode).toBe(401);
    const { app, seen } = mkKb(true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/kb/search' })).statusCode).toBe(400);
    const r = await app.inject({ method: 'GET', url: '/api/v1/kb/search?q=urlop' });
    expect(r.statusCode).toBe(200);
    expect(r.json().hits).toEqual([hit]);
    expect(seen).toMatchObject({ q: 'urlop', limit: 20, personId: admin.id });
  });
});
