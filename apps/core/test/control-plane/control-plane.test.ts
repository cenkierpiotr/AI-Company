import type { AuditEntry } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { InMemoryProcessStore } from '../../src/process/engine.js';
import {
  ControlPlaneService,
  InMemoryControlPlaneState,
  InMemoryManifestStore,
  InMemoryTaskReader,
  ProcessCatalog,
  registerControlPlaneRoutes,
  type ControlIdentity,
} from '../../src/control-plane/index.js';
import { validateMeta } from '../../src/audit/meta.js';
import { RecordingAudit } from '../p2p/helpers.js';

const YAML = `id: 00000000-0000-4000-8000-0000000000d4
name: collections
trigger:
  event_type: evt.receivable.overdue
steps:
  - id: match_payments
    kind: assign_task
    agent: dunning-agent
    task_type: collections.match_payments
  - id: approval
    kind: approval
    zone: critical
    intent_type: intent.settlement.approve
`;
const MANIFEST = { api_version: 'v1alpha1', name: 'demo-agent', role: 'Demo', max_autonomy: 1, skill_version_ids: [randomUUID()], tools: ['query_domain'] };
const ADMIN: ControlIdentity = { id: 'u-admin', role: 'admin' };

function setup(who: ControlIdentity | null = ADMIN) {
  const audit = new RecordingAudit();
  // Jak PgAuditSink: meta przechodzi walidacje allowlisty (P1-H: atrapa bez walidacji ukrywala odrzucane klucze).
  const append = audit.append.bind(audit);
  audit.append = async (e: AuditEntry): Promise<void> => { validateMeta(e.meta); return append(e); };
  const processes = new InMemoryProcessStore();
  const tasks = new InMemoryTaskReader();
  const state = new InMemoryControlPlaneState();
  const service = new ControlPlaneService({
    manifests: new InMemoryManifestStore(),
    state,
    processes,
    catalog: ProcessCatalog.fromYaml([YAML]),
    tasks,
    audit,
    clock: new FakeClock(new Date('2026-12-07T09:00:00Z')),
  });
  const holder: { who: ControlIdentity | undefined } = { who: who ?? undefined };
  const app = Fastify();
  registerControlPlaneRoutes(app, { service, authenticate: async () => holder.who });
  return { app, audit, processes, tasks, state, service, holder };
}
const h = (k: string) => ({ 'idempotency-key': k });

describe('POST /agents/manifests', () => {
  it('rejestruje, jest idempotentne, wersjonuje po zmianie, audytuje', async () => {
    const s = setup();
    const a = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST });
    expect(a.statusCode).toBe(201);
    expect(a.json().version).toBe(1);
    const replay = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const same = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000002'), payload: MANIFEST });
    expect(same.statusCode).toBe(200);
    expect(same.json().created).toBe(false);
    const v2 = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000003'), payload: { ...MANIFEST, role: 'Inna rola' } });
    expect(v2.json().version).toBe(2);
    expect(s.audit.entries.filter((e) => e.action === 'agent.manifest_registered')).toHaveLength(3);
  });
  it('ten sam klucz z inna trescia: IDEMPOTENCY_CONFLICT; brak klucza: VALIDATION_FAILED', async () => {
    const s = setup();
    await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST });
    const c = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: { ...MANIFEST, role: 'x' } });
    expect(c.json().code).toBe('IDEMPOTENCY_CONFLICT');
    const n = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', payload: MANIFEST });
    expect(n.statusCode).toBe(400);
    expect(n.json().code).toBe('VALIDATION_FAILED');
  });
  it('schemat strict: nieznane pole i zakazane narzedzie odrzucone, correlation id w bledzie', async () => {
    const s = setup();
    for (const bad of [{ ...MANIFEST, extra: 1 }, { ...MANIFEST, tools: ['execute_safe_sql'] }, { ...MANIFEST, max_autonomy: 9 }]) {
      const r = await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: { ...h(`key-${randomUUID()}`), 'x-correlation-id': '11111111-1111-4111-8111-111111111111' }, payload: bad });
      expect(r.statusCode).toBe(400);
      expect(r.json().correlation_id).toBe('11111111-1111-4111-8111-111111111111');
    }
  });
  it('role: brak sesji 401, viewer 403', async () => {
    const s = setup(null);
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST })).statusCode).toBe(401);
    s.holder.who = { id: 'v', role: 'viewer' };
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST })).statusCode).toBe(403);
  });
});

describe('POST /agents', () => {
  it('draft i approval: agent nigdy nie jest aktywny, approval tworzy wniosek, decyzja ustawia approved', async () => {
    const s = setup();
    await s.app.inject({ method: 'POST', url: '/api/v1/agents/manifests', headers: h('key-00000001'), payload: MANIFEST });
    const d = await s.app.inject({ method: 'POST', url: '/api/v1/agents', headers: h('key-00000002'), payload: { manifest_name: 'demo-agent', job_title: 'Asystent' } });
    expect(d.statusCode).toBe(201);
    expect(d.json()).toMatchObject({ status: 'draft', active: false });
    const a = await s.app.inject({ method: 'POST', url: '/api/v1/agents', headers: h('key-00000003'), payload: { manifest_name: 'demo-agent', job_title: 'Asystent 2', mode: 'approval' } });
    expect(a.json().status).toBe('pending_approval');
    const pid = a.json().approval_proposal_id as string;
    const own = await s.app.inject({ method: 'POST', url: `/api/v1/control-plane/proposals/${pid}/decision`, payload: { decision: 'approve' } });
    expect(own.statusCode).toBe(403); // SoD: autor nie zatwierdza wlasnego wniosku
    s.holder.who = { id: 'u-approver', role: 'approver' };
    const dec = await s.app.inject({ method: 'POST', url: `/api/v1/control-plane/proposals/${pid}/decision`, payload: { decision: 'approve' } });
    expect(dec.json().status).toBe('approved');
    expect(s.state.agents.get(a.json().id)?.status).toBe('approved');
    const again = await s.app.inject({ method: 'POST', url: `/api/v1/control-plane/proposals/${pid}/decision`, payload: { decision: 'approve' } });
    expect(again.json().code).toBe('CONFLICT');
  });
  it('nieistniejacy manifest: NOT_FOUND; dodatkowe pole: 400', async () => {
    const s = setup();
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/agents', headers: h('key-00000002'), payload: { manifest_name: 'brak-agent', job_title: 'x' } })).json().code).toBe('NOT_FOUND');
    expect((await s.app.inject({ method: 'POST', url: '/api/v1/agents', headers: h('key-00000003'), payload: { manifest_name: 'demo-agent', job_title: 'x', status: 'active' } })).statusCode).toBe(400);
  });
});

describe('POST /processes/instances', () => {
  it('startuje instancje z YAML (bez krokow approval), idempotentnie; nieznany proces NOT_FOUND', async () => {
    const s = setup();
    const r = await s.app.inject({ method: 'POST', url: '/api/v1/processes/instances', headers: h('key-00000001'), payload: { process: 'collections', entity_ref: 'rec-1' } });
    expect(r.statusCode).toBe(201);
    expect(s.processes.instances).toHaveLength(1);
    expect(s.processes.tasks).toHaveLength(1);
    expect(s.processes.tasks[0]?.type).toBe('collections.match_payments');
    await s.app.inject({ method: 'POST', url: '/api/v1/processes/instances', headers: h('key-00000001'), payload: { process: 'collections', entity_ref: 'rec-1' } });
    expect(s.processes.instances).toHaveLength(1);
    const nf = await s.app.inject({ method: 'POST', url: '/api/v1/processes/instances', headers: h('key-00000002'), payload: { process: 'nie-ma' } });
    expect(nf.json().code).toBe('NOT_FOUND');
  });
});

describe('GET /tasks', () => {
  it('filtry, pending=queued, paginacja kursorem, brak payloadu', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) {
      s.tasks.tasks.push({ id: `00000000-0000-4000-8000-00000000000${i}`, instance_id: randomUUID(), agent_id: null, type: 'x.y', state: i < 4 ? 'queued' : 'done', taint: 'internal', available_at: `2026-12-07T09:00:0${i}.000Z`, attempts: 0, payload: { secret: 1 } });
    }
    const p1 = await s.app.inject({ method: 'GET', url: '/api/v1/tasks?status=pending&limit=3' });
    expect(p1.json().items).toHaveLength(3);
    expect(JSON.stringify(p1.json())).not.toContain('secret');
    const p2 = await s.app.inject({ method: 'GET', url: `/api/v1/tasks?status=pending&limit=3&cursor=${p1.json().next_cursor}` });
    expect(p2.json().items).toHaveLength(1);
    expect(p2.json().next_cursor).toBeNull();
    expect((await s.app.inject({ method: 'GET', url: '/api/v1/tasks?status=bogus' })).statusCode).toBe(400);
    expect((await s.app.inject({ method: 'GET', url: '/api/v1/tasks?cursor=zly' })).statusCode).toBe(400);
    s.holder.who = undefined;
    expect((await s.app.inject({ method: 'GET', url: '/api/v1/tasks' })).statusCode).toBe(401);
  });
});

describe('szkice z MCP (propose)', () => {
  it('nie wykonuje operacji, dedup, agent/mcp nie moze decydowac (ADR-0014)', async () => {
    const s = setup();
    const a = await s.service.propose({ kind: 'mcp', id: 'c1' }, 'process_start', { process: 'collections' }, 'cid');
    const b = await s.service.propose({ kind: 'mcp', id: 'c1' }, 'process_start', { process: 'collections' }, 'cid');
    expect(b.id).toBe(a.id);
    expect(s.processes.instances).toHaveLength(0);
    await expect(s.service.decide({ kind: 'mcp', id: 'c1' }, a.id, 'approve', 'cid')).rejects.toMatchObject({ error: { code: 'FORBIDDEN' } });
    const ok = await s.app.inject({ method: 'POST', url: `/api/v1/control-plane/proposals/${a.id}/decision`, payload: { decision: 'approve' } });
    expect(ok.statusCode).toBe(200);
    expect(s.processes.instances).toHaveLength(1);
  });
});

describe('SoD: autor wniosku nie zatwierdza wlasnej zmiany', () => {
  it('czlowiek-wnioskodawca nie zatwierdza, ale moze odrzucic; inny approver zatwierdza', async () => {
    const s = setup();
    const a = await s.service.propose({ kind: 'human', id: 'u-admin', role: 'admin' }, 'process_start', { process: 'collections' }, 'cid');
    await expect(s.service.decide({ kind: 'human', id: 'u-admin', role: 'admin' }, a.id, 'approve', 'cid')).rejects.toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(s.processes.instances).toHaveLength(0);
    const ok = await s.service.decide({ kind: 'human', id: 'u-approver', role: 'approver' }, a.id, 'approve', 'cid');
    expect(ok.status).toBe('approved');
    expect(s.processes.instances).toHaveLength(1);
    const b = await s.service.propose({ kind: 'human', id: 'u-admin', role: 'admin' }, 'process_start', { process: 'collections', entity_ref: 'x' }, 'cid');
    expect((await s.service.decide({ kind: 'human', id: 'u-admin', role: 'admin' }, b.id, 'reject', 'cid')).status).toBe('rejected');
  });
});
