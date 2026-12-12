import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { OFFICE_ROLES, OFFICE_ROLE_CODES, SMALL_TEAM_RECOMMENDABLE_FLAGS, SmallTeamError, WIZARD_QUESTIONS, bossSupportApprovalModes, getBossSupportPreset, recommendStaff } from '../../src/small-team/catalog.js';
import { loadOfficePersonas } from '../../src/small-team/office-personas.js';
import { registerSmallTeamRoutes } from '../../src/small-team/routes.js';
import { isSmallTeamEnabled } from '../../src/small-team/wire.js';
import { isModuleEnabled } from '../../src/module-flags.js';
import { PERSONA_COUNT } from '../../src/ai-hr/persona-catalog.js';

const ROOT = resolve(__dirname, '../../../..');
const ALL_YES = Object.fromEntries(WIZARD_QUESTIONS.map((q) => [q.id, true]));

describe('small-team: flaga modulu', () => {
  it('domyslnie wylaczony, wlacza tylko dokladnie 1', () => {
    expect(isSmallTeamEnabled({})).toBe(false);
    expect(isSmallTeamEnabled({ SMALL_TEAM_ENABLED: 'true' })).toBe(false);
    expect(isSmallTeamEnabled({ SMALL_TEAM_ENABLED: '1' })).toBe(true);
    expect(isModuleEnabled({ SMALL_TEAM_ENABLED: '1' }, 'small-team')).toBe(true);
  });
});

describe('small-team: preset boss_support', () => {
  it('rekomenduje tylko flagi modulowe, nigdy wykonawczych', () => {
    const p = getBossSupportPreset();
    for (const f of Object.keys(p.recommendedFlags)) {
      expect(SMALL_TEAM_RECOMMENDABLE_FLAGS as readonly string[]).toContain(f);
      expect(f).not.toMatch(/EXEC|WRITE|LIVE|SEND/);
    }
    expect(p.roles).toEqual(OFFICE_ROLE_CODES);
  });

  it('polityki: platnosci, podatki, umowy, usuwanie i e-podpis zawsze require_approval', () => {
    const m = bossSupportApprovalModes();
    for (const c of ['payment', 'tax_filing', 'contract_legal', 'data_deletion', 'hr_hiring', 'email_external'] as const) expect(m[c]).toBe('require_approval');
    expect(getBossSupportPreset().esign).toBe('human_only');
    expect(recommendStaff(ALL_YES).esign).toBe('human_only');
  });
});

describe('small-team: kreator recommendStaff', () => {
  it('same "nie" daje pusty wynik, bez flag', () => {
    const r = recommendStaff({});
    expect(r.empty).toBe(true);
    expect(r.roles).toEqual([]);
    expect(r.recommendedFlags).toEqual({});
  });

  it('odpowiedzi mapuja sie na role i flagi', () => {
    const r = recommendStaff({ documents: true, invoices: true, mail_calendar: false });
    expect(r.roles.map((x) => x.code)).toEqual(['document_clerk', 'invoice_clerk']);
    expect(r.recommendedFlags).toEqual({ LEGAL_ENABLED: true, LEDGER_ENABLED: true });
    expect(r.reasons['document_clerk']).toEqual(['documents']);
  });

  it('wszystkie "tak" daje pelna obsade', () => {
    expect(recommendStaff(ALL_YES).roles.map((x) => x.code).sort()).toEqual([...OFFICE_ROLE_CODES].sort());
  });

  it('fail closed: nieznane pytanie, nie-boolean, nie-obiekt', () => {
    expect(() => recommendStaff({ x: true })).toThrow(SmallTeamError);
    expect(() => recommendStaff({ documents: 'tak' })).toThrow(SmallTeamError);
    expect(() => recommendStaff(null)).toThrow(SmallTeamError);
    expect(() => recommendStaff([true])).toThrow(SmallTeamError);
    expect(() => recommendStaff(undefined)).toThrow(SmallTeamError);
  });

  it('kazde pytanie wskazuje istniejaca role, pytania maja unikalne id', () => {
    expect(new Set(WIZARD_QUESTIONS.map((q) => q.id)).size).toBe(WIZARD_QUESTIONS.length);
    for (const q of WIZARD_QUESTIONS) expect(OFFICE_ROLES[q.role]).toBeDefined();
  });
});

describe('small-team: persony i manifesty agentow', () => {
  it('persony biura: kazda rola ma persone, osobny plik nie zmienia katalogu 418', () => {
    const list = loadOfficePersonas(resolve(ROOT, 'config/personas/personas-biuro.json'));
    expect(list.length).toBe(OFFICE_ROLE_CODES.length);
    expect(list.every((p) => p.autonomyLevel === 1)).toBe(true);
    const main = JSON.parse(readFileSync(resolve(ROOT, 'config/personas/personas.json'), 'utf8')) as unknown[];
    expect(main.length).toBe(PERSONA_COUNT);
  });

  it('manifesty agentow: autonomia 1, tylko narzedzia z allowlisty, zero wlasnej platnosci', () => {
    const allowed = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
    for (const role of OFFICE_ROLE_CODES) {
      const a = parse(readFileSync(resolve(ROOT, OFFICE_ROLES[role].agentManifest), 'utf8')) as { max_autonomy: number; tools: string[]; approval: { payment_threshold_minor: number } };
      expect(a.max_autonomy).toBe(1);
      expect(a.tools.every((t) => allowed.has(t))).toBe(true);
      expect(a.approval.payment_threshold_minor).toBe(0);
    }
  });
});

describe('small-team: trasy', () => {
  const build = (enabled: boolean, authed = true) => {
    const app = Fastify();
    registerSmallTeamRoutes(app, { enabled, authenticate: async () => (authed ? { id: 'u1', role: 'viewer' as const } : undefined) });
    return app;
  };

  it('401 bez uwierzytelnienia, 409 gdy modul wylaczony', async () => {
    expect((await build(true, false).inject({ method: 'GET', url: '/api/v1/small-team/preset' })).statusCode).toBe(401);
    const r = await build(false).inject({ method: 'GET', url: '/api/v1/small-team/preset' });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('SMALL_TEAM_DISABLED');
  });

  it('preset i pytania dostepne dla zalogowanego (odczyt)', async () => {
    const app = build(true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/small-team/preset' })).json().preset.id).toBe('boss_support');
    const q = (await app.inject({ method: 'GET', url: '/api/v1/small-team/questions' })).json().questions;
    expect(q.length).toBe(WIZARD_QUESTIONS.length);
    expect(q[0]).not.toHaveProperty('role');
  });

  it('POST recommend: wynik i 400 dla blednych odpowiedzi', async () => {
    const app = build(true);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/small-team/recommend', payload: { answers: { invoices: true } } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().recommendation.roles[0].code).toBe('invoice_clerk');
    const bad = await app.inject({ method: 'POST', url: '/api/v1/small-team/recommend', payload: { answers: { zly: true } } });
    expect(bad.statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/small-team/recommend', payload: {} })).statusCode).toBe(400);
  });
});
