import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { validateRaci, type PositionDirectory, type RaciEntry } from '../../src/org/raci.js';
import { evaluateFourEyes, type FourEyesConfig } from '../../src/policy/four-eyes.js';
import { evaluatePaymentApproval, evaluateSoloApproval } from '../../src/policy/solo-mode.js';
import { OWNER_POSITION, PROCESS_DEPARTMENT, PROFILES, agentPositionCode } from '../../src/profiles/catalog.js';
import { registerProfilesRoutes } from '../../src/profiles/routes.js';
import { FakeOrgSeedPort } from '../../src/profiles/seed-port.js';
import { ProfilesError, ProfilesService, type ProfilesActor } from '../../src/profiles/service.js';
import { InMemoryProfilesStore } from '../../src/profiles/store.js';
import { PROFILE_APPLY_INTENT, PROFILE_IDS } from '../../src/profiles/types.js';
import { createProfiles, isProfilesEnabled } from '../../src/profiles/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const OWNER: ProfilesActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: ProfilesActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000048001' };
const ACCOUNTANT = '22222222-2222-4222-8222-222222222222';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryProfilesStore();
  const org = new FakeOrgSeedPort();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new ProfilesService({ clock, store, org, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, org, inbox, audit, svc };
}

describe('profiles: katalog (W48-T01/T02)', () => {
  it('4 profile, rosnaca liczba dzialow i stanowisk', () => {
    expect(PROFILE_IDS).toEqual(['micro', 'small', 'medium', 'large']);
    const sizes = PROFILE_IDS.map((p) => PROFILES[p].departments.length);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(new Set(sizes).size).toBe(4);
    const pos = PROFILE_IDS.map((p) => PROFILES[p].positions.length);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it('kazdy profil: RACI przechodzi walidator org (jedno A czlowiek, >=1 R) dla kazdego wlaczonego procesu', () => {
    for (const id of PROFILE_IDS) {
      const def = PROFILES[id];
      const dir: PositionDirectory = { kindOf: (p) => def.positions.find((x) => x.code === p)?.kind ?? null };
      const processes = Object.entries(PROCESS_DEPARTMENT).filter(([, d]) => def.departments.includes(d)).map(([p]) => p);
      expect(processes.length).toBeGreaterThan(0);
      for (const process of processes) {
        const entries: RaciEntry[] = def.raci.filter((r) => r.process === process).map((r) => ({ processDefId: process, positionId: r.positionCode, role: r.role }));
        const res = validateRaci({ processDefId: process, requiresHumanSignature: true, entries }, dir);
        expect(res.ok, `${id}/${process}`).toBe(true);
      }
      // brak RACI dla procesow wylaczonych dzialow
      for (const r of def.raci) expect(def.departments).toContain(PROCESS_DEPARTMENT[r.process]);
    }
  });

  it('kody stanowisk unikalne, wlasciciel to czlowiek, kazdy dzial ma agenta, agent nigdy nie jest A', () => {
    for (const id of PROFILE_IDS) {
      const def = PROFILES[id];
      const codes = def.positions.map((p) => p.code);
      expect(new Set(codes).size).toBe(codes.length);
      expect(def.positions.find((p) => p.code === OWNER_POSITION)?.kind).toBe('human');
      for (const d of def.departments) expect(codes).toContain(agentPositionCode(d));
      for (const r of def.raci.filter((x) => x.role === 'A')) expect(def.positions.find((p) => p.code === r.positionCode)?.kind).toBe('human');
    }
  });

  it('dzialy rdzeniowe w kazdym profilu; mikro bez kierownikow (wlasciciel jest A)', () => {
    for (const id of PROFILE_IDS) for (const d of ['compliance', 'audit', 'finance'] as const) expect(PROFILES[id].departments).toContain(d);
    expect(PROFILES.micro.positions.filter((p) => p.kind === 'human')).toHaveLength(1);
  });
});

describe('profiles: serwis (W48-T01..T03)', () => {
  it('applyProfile: zapisuje profil, rejestr dzialow i zasila org; ponowne zastosowanie jest idempotentne', async () => {
    const s = setup();
    const r1 = await s.svc.applyProfile({ profile: 'small' }, OWNER);
    expect(r1.seeded.positions).toBe(PROFILES.small.positions.length);
    expect(r1.seeded.raci).toBe(PROFILES.small.raci.length);
    expect(s.org.positions.size).toBe(PROFILES.small.positions.length);
    const r2 = await s.svc.applyProfile({ profile: 'small' }, OWNER);
    expect(r2.seeded).toEqual({ positions: 0, processes: 0, raci: 0 });
    expect(s.org.raci.size).toBe(PROFILES.small.raci.length);
    expect((await s.svc.getState()).profile?.profile).toBe('small');
  });

  it('awans profilu dopisuje tylko brakujace stanowiska', async () => {
    const s = setup();
    await s.svc.applyProfile({ profile: 'micro' }, OWNER);
    const before = s.org.positions.size;
    const r = await s.svc.applyProfile({ profile: 'medium' }, OWNER);
    expect(s.org.positions.size).toBe(PROFILES.medium.positions.length);
    expect(r.seeded.positions).toBe(PROFILES.medium.positions.length - before);
  });

  it('agent nie moze zastosowac profilu ani zmienic dzialu (FORBIDDEN); moze tylko zaproponowac przez inbox', async () => {
    const s = setup();
    await expect(s.svc.applyProfile({ profile: 'small' }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.setDepartment('hr', true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.addExternalSigner({ personRef: ACCOUNTANT, role: 'accountant' }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(s.store.profile).toBeUndefined();
    const p = await s.svc.proposeProfile({ profile: 'small' }, AGENT);
    expect(p.intentId).toBeTruthy();
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]?.type).toBe(PROFILE_APPLY_INTENT);
    expect(s.inbox.items[0]?.agentId).toBe(AGENT.id);
    expect(s.store.profile).toBeUndefined();
  });

  it('walidacja: nieznany profil, tryb jednoosobowy tylko dla mikro', async () => {
    const s = setup();
    await expect(s.svc.applyProfile({ profile: 'gigant' }, OWNER)).rejects.toBeInstanceOf(ProfilesError);
    await expect(s.svc.applyProfile({ profile: '' }, OWNER)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.applyProfile({ profile: 'small', soloMode: true }, OWNER)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.proposeProfile({ profile: 'large', soloMode: true }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await s.svc.applyProfile({ profile: 'micro', soloMode: true }, OWNER);
    expect(await s.svc.isSoloMode()).toBe(true);
    await s.svc.applyProfile({ profile: 'small' }, OWNER);
    expect(await s.svc.isSoloMode()).toBe(false);
  });

  it('rejestr dzialow: widoczne tylko wlaczone; bez profilu tylko rdzen (fail closed)', async () => {
    const s = setup();
    expect((await s.svc.visibleDepartments()).sort()).toEqual(['audit', 'compliance', 'finance']);
    await s.svc.applyProfile({ profile: 'micro' }, OWNER);
    const v = await s.svc.visibleDepartments();
    expect(v).not.toContain('hr');
    expect(v).toContain('sales');
    expect(await s.svc.isDepartmentEnabled('hr')).toBe(false);
    await s.svc.setDepartment('hr', true, OWNER);
    expect(await s.svc.isDepartmentEnabled('hr')).toBe(true);
    await s.svc.setDepartment('hr', false, OWNER);
    expect(await s.svc.isDepartmentEnabled('hr')).toBe(false);
  });

  it('dzialu rdzeniowego nie wylaczysz; nieznany dzial odrzucony; reczne wlaczenie przezywa zmiane profilu', async () => {
    const s = setup();
    await s.svc.applyProfile({ profile: 'micro' }, OWNER);
    await expect(s.svc.setDepartment('audit', false, OWNER)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.setDepartment('kosmos', true, OWNER)).rejects.toMatchObject({ code: 'INVALID' });
    await s.svc.setDepartment('legal', true, OWNER);
    await s.svc.applyProfile({ profile: 'micro' }, OWNER);
    expect(await s.svc.isDepartmentEnabled('legal')).toBe(true);
  });
});

describe('profiles: zewnetrzni podpisujacy (W48-T04)', () => {
  it('dodanie jest idempotentne, odwolanie dezaktywuje, ponowne dodanie dziala', async () => {
    const s = setup();
    const a = await s.svc.addExternalSigner({ personRef: ACCOUNTANT, role: 'accountant' }, OWNER);
    const b = await s.svc.addExternalSigner({ personRef: ACCOUNTANT, role: 'accountant' }, OWNER);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect((await s.svc.activeSignerRefs()).has(ACCOUNTANT)).toBe(true);
    expect(await s.svc.revokeExternalSigner(ACCOUNTANT, OWNER)).toBe(true);
    expect(await s.svc.revokeExternalSigner(ACCOUNTANT, OWNER)).toBe(false);
    expect((await s.svc.activeSignerRefs()).size).toBe(0);
    expect((await s.svc.addExternalSigner({ personRef: ACCOUNTANT, role: 'attorney' }, OWNER)).created).toBe(true);
  });

  it('odrzuca zle dane: nie-uuid, nieznana rola, wlasciciel jako wlasny podpisujacy', async () => {
    const s = setup();
    await expect(s.svc.addExternalSigner({ personRef: 'jan.kowalski@lumera.example', role: 'accountant' }, OWNER)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addExternalSigner({ personRef: ACCOUNTANT, role: 'szef' }, OWNER)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.addExternalSigner({ personRef: OWNER.id, role: 'trusted_person' }, OWNER)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('policy/solo-mode: zewnetrzny drugi podpis zamiast czterech oczu (W48-T04)', () => {
  const cfg: FourEyesConfig = { thresholdMinor: 1000n, authorizedRoles: ['approver'] };
  const base = { authorPersonId: AGENT.id, ownerPersonId: OWNER.id, sameBeneficiaryTodayMinor: 0n, newBeneficiary: false, activeExternalSigners: new Set([ACCOUNTANT]) };
  const owner = { personId: OWNER.id, kind: 'human' as const };
  const ext = { personId: ACCOUNTANT, kind: 'human' as const };

  it('four-eyes sam w sobie blokuje solo: jedna osoba nie spelni dwoch zatwierdzen', () => {
    const v = evaluateFourEyes(cfg, { ...base, amountMinor: 5000n, approvals: [{ personId: OWNER.id, role: 'approver' }] });
    expect(v.ok).toBe(false);
  });

  it('ponizej progu: wystarczy zatwierdzenie wlasciciela', () => {
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: 100n, ownerApproval: owner })).toEqual({ ok: true, required: 1, externalSignatureUsed: false });
  });

  it('powyzej progu lub nowy beneficjent: wymagany zewnetrzny podpis', () => {
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: 5000n, ownerApproval: owner })).toMatchObject({ ok: false, code: 'EXTERNAL_SIGNATURE_MISSING', required: 2 });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: 100n, newBeneficiary: true, ownerApproval: owner })).toMatchObject({ ok: false, code: 'EXTERNAL_SIGNATURE_MISSING' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: 5000n, ownerApproval: owner, externalSignature: ext })).toEqual({ ok: true, required: 2, externalSignatureUsed: true });
  });

  it('anty-dzielenie kwoty: suma dnia liczy sie do progu', () => {
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: 600n, sameBeneficiaryTodayMinor: 600n, ownerApproval: owner })).toMatchObject({ ok: false, code: 'EXTERNAL_SIGNATURE_MISSING' });
  });

  it('negatywne: brak zatwierdzenia wlasciciela, agent, obcy zatwierdzajacy, niezarejestrowany lub odwolany podpisujacy, samopodpis', () => {
    const amount = 5000n;
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount })).toMatchObject({ code: 'OWNER_APPROVAL_MISSING' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, ownerApproval: { personId: OWNER.id, kind: 'agent' } })).toMatchObject({ code: 'AGENT_NOT_ALLOWED' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, ownerApproval: { personId: ACCOUNTANT, kind: 'human' } })).toMatchObject({ code: 'APPROVER_NOT_OWNER' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, ownerApproval: owner, externalSignature: { personId: ACCOUNTANT, kind: 'agent' } })).toMatchObject({ code: 'AGENT_NOT_ALLOWED' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, ownerApproval: owner, externalSignature: { personId: '33333333-3333-4333-8333-333333333333', kind: 'human' } })).toMatchObject({ code: 'SIGNER_NOT_EXTERNAL' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, activeExternalSigners: new Set(), ownerApproval: owner, externalSignature: ext })).toMatchObject({ code: 'SIGNER_NOT_EXTERNAL' });
    expect(evaluateSoloApproval(cfg, { ...base, amountMinor: amount, activeExternalSigners: new Set([OWNER.id]), ownerApproval: owner, externalSignature: owner })).toMatchObject({ code: 'SELF_SIGNATURE' });
  });

  it('rezim: bez trybu solo dziala four-eyes bez zmian; solo bez danych = odrzucone', () => {
    const four = evaluatePaymentApproval(cfg, { ...base, soloMode: false, amountMinor: 5000n, approvals: [{ personId: 'x1', role: 'approver' }] });
    expect(four.regime).toBe('four-eyes');
    expect(four.verdict.ok).toBe(false);
    const none = evaluatePaymentApproval(cfg, { ...base, soloMode: true, amountMinor: 5000n, approvals: [] });
    expect(none).toMatchObject({ regime: 'solo', verdict: { ok: false, code: 'OWNER_APPROVAL_MISSING' } });
    const ok = evaluatePaymentApproval(cfg, { ...base, soloMode: true, amountMinor: 5000n, approvals: [], solo: { ownerPersonId: OWNER.id, ownerApproval: owner, externalSignature: ext, activeExternalSigners: new Set([ACCOUNTANT]) } });
    expect(ok.verdict.ok).toBe(true);
  });
});

describe('profiles: wire, trasy, YAML', () => {
  it('modul domyslnie wylaczony', () => {
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(isProfilesEnabled({})).toBe(false);
    expect(isProfilesEnabled({ PROFILES_ENABLED: 'true' })).toBe(false);
    expect(createProfiles({ ...w, env: {} })).toBeUndefined();
    expect(createProfiles({ ...w, env: { PROFILES_ENABLED: '1' }, store: s.store })?.service).toBeInstanceOf(ProfilesService);
  });

  it('trasy: 401 bez sesji, 403 dla nie-admina, 409 gdy wylaczony, admin dziala; widoczne dzialy dla viewera', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: ProfilesService) => {
      const app = Fastify();
      registerProfilesRoutes(app, { service, authenticate: async () => who });
      return app;
    };
    const on = await mk(s.svc);
    expect((await on.inject({ method: 'POST', url: '/api/v1/profiles/apply', payload: { profile: 'micro' } })).statusCode).toBe(401);
    who = { id: OWNER.id, role: 'approver' };
    expect((await on.inject({ method: 'POST', url: '/api/v1/profiles/apply', payload: { profile: 'micro' } })).statusCode).toBe(403);
    who = { id: OWNER.id, role: 'admin' };
    expect((await on.inject({ method: 'POST', url: '/api/v1/profiles/apply', payload: { profile: 'xxl' } })).statusCode).toBe(400);
    const ok = await on.inject({ method: 'POST', url: '/api/v1/profiles/apply', payload: { profile: 'micro', soloMode: true } });
    expect(ok.statusCode).toBe(200);
    who = { id: OWNER.id, role: 'viewer' };
    const vis = (await on.inject({ method: 'GET', url: '/api/v1/profiles/visible-departments' })).json() as { filtering: boolean; departments: { code: string }[] };
    expect(vis.filtering).toBe(true);
    expect(vis.departments.map((d) => d.code)).not.toContain('hr');
    expect((await on.inject({ method: 'GET', url: '/api/v1/profiles/state' })).statusCode).toBe(403);
    const off = await mk(undefined);
    who = { id: OWNER.id, role: 'admin' };
    expect((await off.inject({ method: 'POST', url: '/api/v1/profiles/apply', payload: { profile: 'micro' } })).statusCode).toBe(409);
    who = { id: OWNER.id, role: 'viewer' };
    expect((await off.inject({ method: 'GET', url: '/api/v1/profiles/visible-departments' })).json()).toMatchObject({ filtering: false });
  }, 30_000);

  it('proces ma dokladnie jeden krok approval na intent.profiles.apply; agent z allowlisty narzedzi, autonomia 1', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/company-profile.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: PROFILE_APPLY_INTENT }]);
    const a = parse(readFileSync(resolve(ROOT, 'agents/profiles/configurator.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']).toContain(t);
  });
});
