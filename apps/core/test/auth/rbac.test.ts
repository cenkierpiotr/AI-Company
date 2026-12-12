import { roleAtLeast } from '@acos/contracts';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { requireRole } from '../../src/auth/rbac.js';
import type { Identity } from '../../src/auth/tokens.js';

describe('roleAtLeast', () => {
  it('porządkuje viewer < approver < compliance < admin (M1-T15)', () => {
    expect(roleAtLeast('admin', 'viewer')).toBe(true);
    expect(roleAtLeast('approver', 'approver')).toBe(true);
    expect(roleAtLeast('viewer', 'approver')).toBe(false);
    expect(roleAtLeast('approver', 'admin')).toBe(false);
    expect(roleAtLeast('compliance', 'approver')).toBe(true);
    expect(roleAtLeast('compliance', 'admin')).toBe(false);
    expect(roleAtLeast('admin', 'compliance')).toBe(true);
    expect(roleAtLeast('viewer', 'compliance')).toBe(false);
  });
});

function appWith(identity: Identity | undefined, min: 'admin' | 'approver' | 'viewer') {
  const app = Fastify({ logger: false });
  const guard = requireRole(async () => identity, min);
  app.get('/x', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    return { ok: true, role: who.role };
  });
  return app;
}

describe('requireRole', () => {
  it('401 bez tożsamości', async () => {
    const res = await appWith(undefined, 'viewer').inject({ url: '/x' });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('UNAUTHENTICATED');
  });

  it('403 gdy rola za niska', async () => {
    const res = await appWith({ kind: 'human', personId: 'p', role: 'viewer' }, 'approver').inject({ url: '/x' });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('FORBIDDEN');
  });

  it('przepuszcza rolę równą lub wyższą', async () => {
    const res = await appWith({ kind: 'human', personId: 'p', role: 'admin' }, 'approver').inject({ url: '/x' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, role: 'admin' });
  });

  it('tożsamość serwisowa (agent) nie przechodzi bramy ról ludzkich', async () => {
    const res = await appWith({ kind: 'service', agentId: 'a' }, 'viewer').inject({ url: '/x' });
    expect(res.statusCode).toBe(403);
  });
});
