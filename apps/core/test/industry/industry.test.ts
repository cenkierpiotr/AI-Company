import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { PROCESS_DEPARTMENT } from '../../src/profiles/catalog.js';
import { CORE_DEPARTMENTS } from '../../src/profiles/types.js';
import { loadPacks, parsePack } from '../../src/industry/pack-loader.js';
import { registerIndustryRoutes } from '../../src/industry/routes.js';
import { FakeIndustryHostPort, IndustryError, IndustryService, type IndustryActor } from '../../src/industry/service.js';
import { InMemoryIndustryStore } from '../../src/industry/store.js';
import { INDUSTRY_APPLY_INTENT, INDUSTRY_IDS, RECOMMENDABLE_FLAGS } from '../../src/industry/types.js';
import { createIndustry, industryMode, isIndustryEnabled } from '../../src/industry/wire.js';

const DIR = resolve(__dirname, '../../../../industry') + '/';
const packs = loadPacks(DIR);
const OWNER: IndustryActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: IndustryActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000048002' };

function setup(mode: 'draft' | 'live' = 'draft', host = new FakeIndustryHostPort('micro')) {
  const store = new InMemoryIndustryStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new IndustryService({ clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), store, packs, host, inbox, audit, mode, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { store, inbox, audit, host, svc };
}

describe('industry: pakiety YAML', () => {
  it('8 branz, kazda przechodzi schemat i ma core + rodo + ai_act', () => {
    expect(Object.keys(packs).sort()).toEqual([...INDUSTRY_IDS].sort());
    for (const id of INDUSTRY_IDS) {
      const p = packs[id];
      for (const c of CORE_DEPARTMENTS) expect(p.departments).toContain(c);
      expect(p.compliance).toContain('rodo');
      expect(p.compliance).toContain('ai_act');
      for (const proc of p.processes) expect(p.departments).toContain(PROCESS_DEPARTMENT[proc]);
      for (const f of Object.keys(p.flags)) expect(RECOMMENDABLE_FLAGS as readonly string[]).toContain(f);
    }
  });

  it('pakiety sie roznia (compliance i zestaw dzialow)', () => {
    expect(new Set(INDUSTRY_IDS.map((i) => packs[i].compliance.join(','))).size).toBe(8);
    expect(packs.healthcare.compliance).toContain('dane_zdrowotne');
    expect(packs.construction.compliance).toContain('pzp');
    expect(packs.finance.compliance).toContain('dora');
    expect(packs.ngo.minProfile).toBe('micro');
  });

  const base = readBase();
  it('schemat odrzuca: nieznany klucz, flage wykonawcza, brak dzialu rdzeniowego, proces bez dzialu, brak rodo', () => {
    expect(() => parsePack(base, 't')).not.toThrow();
    expect(() => parsePack(base + 'extra: 1\n', 't')).toThrow(/niepoprawny/);
    expect(() => parsePack(base.replace('flags:\n  LEDGER_ENABLED: true', 'flags:\n  BANK_EXEC_ENABLED: true'), 't')).toThrow();
    expect(() => parsePack(base.replace('departments: [finance, compliance, audit, sales]', 'departments: [finance, compliance, sales]'), 't')).toThrow(/rdzeniowego/);
    expect(() => parsePack(base.replace('processes: [sales-lead]', 'processes: [collections]'), 't')).toThrow(/wymaga dzialu/);
    expect(() => parsePack(base.replace('compliance: [rodo, ai_act]', 'compliance: [rodo]'), 't')).toThrow(/ai_act/);
    expect(() => parsePack(base.replace('agent_roles: [ai-finance]', 'agent_roles: [ai-hr]'), 't')).toThrow(/bez wlaczonego/);
  });
});

function readBase(): string {
  return ['id: ngo', 'label: Test NGO', 'description: Pakiet testowy.', 'min_profile: micro', 'departments: [finance, compliance, audit, sales]', 'processes: [sales-lead]', 'agent_roles: [ai-finance]', 'compliance: [rodo, ai_act]', 'flags:', '  LEDGER_ENABLED: true', ''].join('\n');
}

describe('industry: serwis', () => {
  it('plan: brakujace dzialy, ostrzezenie o minimalnym profilu, bez zmian stanu', async () => {
    const { svc, store, host } = setup();
    const plan = await svc.plan('manufacturing');
    expect(plan.enableDepartments).toContain('logistics');
    expect(plan.alreadyEnabled).toEqual(expect.arrayContaining([...CORE_DEPARTMENTS]));
    expect(plan.profileBelowMinimum).toBe(true);
    expect((await svc.plan('ngo')).profileBelowMinimum).toBe(false);
    expect(store.selection).toBeUndefined();
    expect(host.calls).toEqual([]);
  });

  it('nieznana branza = INVALID', async () => {
    const { svc } = setup();
    await expect(svc.plan('kosmos')).rejects.toBeInstanceOf(IndustryError);
  });

  it('propose (agent): tylko inbox, bez zmiany stanu', async () => {
    const { svc, inbox, store, audit } = setup();
    const r = await svc.propose({ industry: 'commerce' }, AGENT);
    expect(inbox.items.length).toBe(1);
    expect(JSON.stringify(inbox.items[0])).toContain(INDUSTRY_APPLY_INTENT);
    expect(r.plan.industry).toBe('commerce');
    expect(store.selection).toBeUndefined();
    expect(audit.entries.length).toBe(1);
  });

  it('apply: agent odrzucony, czlowiek w trybie draft zapisuje wybor bez zmian w dzialach', async () => {
    const { svc, store, host } = setup('draft');
    await expect(svc.apply({ industry: 'ngo' }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const r = await svc.apply({ industry: 'ngo' }, OWNER);
    expect(r.mode).toBe('draft');
    expect(store.selection?.industry).toBe('ngo');
    expect(store.log[0]).toMatchObject({ mode: 'draft', departmentsAdded: 0 });
    expect(host.calls).toEqual([]);
    expect((await svc.getState()).compliance).toContain('sprawozdawczosc_ngo');
  });

  it('apply w trybie live: wlacza tylko brakujace dzialy i nigdy nie wylacza', async () => {
    const host = new FakeIndustryHostPort('medium', ['finance', 'compliance', 'audit', 'marketing']);
    const { svc, store } = setup('live', host);
    const r = await svc.apply({ industry: 'healthcare' }, OWNER);
    expect(host.calls.sort()).toEqual(packs.healthcare.departments.filter((d) => d !== 'finance' && d !== 'compliance' && d !== 'audit').sort());
    expect(host.enabled).toContain('marketing');
    expect(store.log[0]?.departmentsAdded).toBe(host.calls.length);
    expect(r.plan.profileBelowMinimum).toBe(false);
    const again = await svc.apply({ industry: 'healthcare' }, OWNER);
    expect(again.plan.enableDepartments).toEqual([]);
  });
});

describe('industry: wire i trasy', () => {
  it('flaga domyslnie wylaczona, tryb domyslnie draft', () => {
    expect(isIndustryEnabled({})).toBe(false);
    expect(isIndustryEnabled({ INDUSTRY_ENABLED: '1' })).toBe(true);
    expect(industryMode({})).toBe('draft');
    expect(industryMode({ INDUSTRY_MODE: 'live' })).toBe('live');
    const w = { db: { query: async () => ({ rows: [] }) } as never, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(createIndustry({ ...w, env: {} })).toBeUndefined();
    expect(createIndustry({ ...w, env: { INDUSTRY_ENABLED: '1' }, packs })?.service).toBeInstanceOf(IndustryService);
  });

  it('trasy: 409 gdy wylaczony, 401 bez auth, 403 nie-admin, apply przez admina', async () => {
    const off = Fastify();
    registerIndustryRoutes(off, { authenticate: async () => ({ id: OWNER.id, role: 'admin' }) });
    expect((await off.inject({ method: 'GET', url: '/api/v1/industry/packs' })).statusCode).toBe(409);

    const { svc } = setup();
    let role: 'admin' | 'viewer' | undefined = undefined;
    const app = Fastify();
    registerIndustryRoutes(app, { service: svc, authenticate: async () => (role ? { id: OWNER.id, role } : undefined) });
    expect((await app.inject({ method: 'GET', url: '/api/v1/industry/packs' })).statusCode).toBe(401);
    role = 'viewer';
    const list = await app.inject({ method: 'GET', url: '/api/v1/industry/packs' });
    expect(list.statusCode).toBe(200);
    expect(list.json().packs.length).toBe(8);
    expect((await app.inject({ method: 'POST', url: '/api/v1/industry/apply', payload: { industry: 'ngo' } })).statusCode).toBe(403);
    role = 'admin';
    const bad = await app.inject({ method: 'POST', url: '/api/v1/industry/apply', payload: { industry: 'zzz' } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/industry/apply', payload: { industry: 'ngo' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().mode).toBe('draft');
    expect((await app.inject({ method: 'GET', url: '/api/v1/industry/state' })).json().selection.industry).toBe('ngo');
  });
});
