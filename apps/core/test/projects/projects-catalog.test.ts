import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { ProjectsDirectoryAdapter } from '../../src/projects/directory.js';
import { registerProjectsRoutes } from '../../src/projects/routes.js';
import { ProjectsError, ProjectsService, type ProjectsActor } from '../../src/projects/service.js';
import { InMemoryProjectsStore } from '../../src/projects/store.js';
import { createProjectDirectory, createProjects } from '../../src/projects/wire.js';
import { FakeProjectDirectory } from '../../src/table-kit/table.js';

const H1: ProjectsActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };

function setup() {
  const store = new InMemoryProjectsStore();
  let n = 0;
  const svc = new ProjectsService({
    clock: new FakeClock(new Date('2026-12-01T10:00:00Z')),
    store,
    inbox: new FakeInboxSink(),
    audit: new FakeAuditSink(),
    ledger: { listProjectCosts: async () => [] },
    invoicing: { createDraft: async () => ({ draftRef: 'x', reused: false }) },
    newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return { store, svc };
}

describe('katalog projektow, cykl zycia, kamienie milowe', () => {
  it('listProjects zwraca projekty z limitem, getProject po id', async () => {
    const { svc } = setup();
    const a = await svc.createProject({ code: 'LUM-001', name: 'Portal Lumera', methodology: 'waterfall', startDate: '2026-12-01' }, H1);
    await svc.createProject({ code: 'LUM-002', name: 'Sklep Lumera', methodology: 'pmbok', startDate: '2026-12-02' }, H1);
    expect(await svc.listProjects()).toHaveLength(2);
    expect(await svc.listProjects(1)).toHaveLength(1);
    expect((await svc.getProject(a.project.id))?.code).toBe('LUM-001');
    expect(await svc.getProject('brak')).toBeUndefined();
  });

  it('lifecycle zwraca projekt, bramki i posortowane kamienie milowe; nieznany projekt = NOT_FOUND', async () => {
    const { svc } = setup();
    const { project } = await svc.createProject({ code: 'LUM-001', name: 'Portal Lumera', methodology: 'waterfall', startDate: '2026-12-01' }, H1);
    await svc.proposeCharter(project.id, H1);
    await svc.approveCharter(project.id, H1);
    await svc.addMilestone({ projectId: project.id, name: 'M2', phase: 'design', dueDate: '2026-12-20', billingMinor: null }, H1);
    await svc.addMilestone({ projectId: project.id, name: 'M1', phase: 'requirements', dueDate: '2026-12-10', billingMinor: null }, H1);
    const lc = await svc.lifecycle(project.id);
    expect(lc.project.status).toBe('active');
    expect(lc.gates).toHaveLength(5);
    expect(lc.milestones.map((m) => m.name)).toEqual(['M1', 'M2']);
    await expect(svc.lifecycle('brak')).rejects.toBeInstanceOf(ProjectsError);
  });

  it('adapter katalogu mapuje projekt na {id,title}', async () => {
    const { svc } = setup();
    const { project } = await svc.createProject({ code: 'LUM-001', name: 'Portal Lumera', methodology: 'waterfall', startDate: '2026-12-01' }, H1);
    const dir = new ProjectsDirectoryAdapter(svc);
    expect(await dir.get(project.id)).toEqual({ id: project.id, title: 'Portal Lumera' });
    expect(await dir.get('brak')).toBeUndefined();
  });

  it('flagi: domyslnie fake; real tylko przy PROJECTS_ENABLED=1 i PROJECTS_DIRECTORY=real', () => {
    const fake = new FakeProjectDirectory();
    const base = { db: { query: async () => ({ rows: [] }) } as never, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink(), store: new InMemoryProjectsStore() };
    const off = createProjects({ ...base, env: {} });
    expect(createProjectDirectory(off, {}, fake)).toBe(fake);
    const on = createProjects({ ...base, env: { PROJECTS_ENABLED: '1' } });
    expect(createProjectDirectory(on, { PROJECTS_ENABLED: '1' }, fake)).toBe(fake);
    expect(createProjectDirectory(on, { PROJECTS_ENABLED: '1', PROJECTS_DIRECTORY: 'real' }, fake)).toBeInstanceOf(ProjectsDirectoryAdapter);
    expect(createProjectDirectory(off, { PROJECTS_DIRECTORY: 'real' }, fake)).toBe(fake);
  });

  it('trasy GET: 401 bez auth, 409 gdy wylaczony, 200 z katalogiem', async () => {
    const { svc } = setup();
    await svc.createProject({ code: 'LUM-001', name: 'Portal Lumera', methodology: 'waterfall', startDate: '2026-12-01' }, H1);
    const mk = async (service: ProjectsService | undefined, authed: boolean) => {
      const app = Fastify();
      registerProjectsRoutes(app, { ...(service ? { service } : {}), authenticate: async () => (authed ? { id: H1.id, role: 'viewer' as const } : undefined) });
      return app;
    };
    expect((await (await mk(svc, false)).inject({ method: 'GET', url: '/api/v1/projects/catalog' })).statusCode).toBe(401);
    expect((await (await mk(undefined, true)).inject({ method: 'GET', url: '/api/v1/projects/catalog' })).statusCode).toBe(409);
    const r = await (await mk(svc, true)).inject({ method: 'GET', url: '/api/v1/projects/catalog' });
    expect(r.statusCode).toBe(200);
    expect(r.json().projects).toHaveLength(1);
    expect((await (await mk(svc, true)).inject({ method: 'GET', url: '/api/v1/projects/lifecycle?projectId=brak' })).statusCode).toBe(404);
  });
});
