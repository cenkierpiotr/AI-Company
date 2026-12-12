import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { HrError, HrService, type HrActor } from '../../src/hr/service.js';
import { InMemoryHrStore } from '../../src/hr/store.js';
import { createHr, isHrEnabled, parseHrRetentionDays } from '../../src/hr/wire.js';
import { HR_OFFER_INTENT } from '../../src/hr/types.js';

const ROOT = resolve(__dirname, '../../../..');
const HR: HrActor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const AGENT: HrActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000c06' };
const PERSON = '11111111-1111-4111-8111-111111111111';
const DAY = 86_400_000;

function setup() {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const store = new InMemoryHrStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new HrService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}

async function candidate(s: ReturnType<typeof setup>, personRef = PERSON) {
  const pos = await s.svc.openPosition('Specjalista ds. sprzedazy', HR);
  const { candidate: c } = await s.svc.registerCandidate({ positionId: pos.id, personRef, legalBasis: 'consent' }, HR);
  return { pos, c };
}

describe('HR: rekrutacja', () => {
  it('kandydat ma podstawe prawna i termin retencji', async () => {
    const s = setup();
    const { c } = await candidate(s);
    expect(c.legalBasis).toBe('consent');
    expect(Date.parse(c.retentionUntil) - Date.parse(c.registeredAt)).toBe(180 * DAY);
    await expect(s.svc.registerCandidate({ positionId: c.positionId, personRef: 'x', legalBasis: 'bogus' as never }, HR)).rejects.toBeInstanceOf(HrError);
  });

  it('idempotencja: to samo zgloszenie dwa razy nie tworzy dwoch kandydatow', async () => {
    const s = setup();
    const { pos, c } = await candidate(s);
    const again = await s.svc.registerCandidate({ positionId: pos.id, personRef: PERSON, legalBasis: 'consent' }, HR);
    expect(again.created).toBe(false);
    expect(again.candidate.id).toBe(c.id);
    expect(s.store.candidates.size).toBe(1);
  });

  it('rekomendacja agenta nie zmienia statusu na zatrudniony ani odrzucony', async () => {
    const s = setup();
    const { c } = await candidate(s);
    for (const rec of ['advance', 'reject', 'hold'] as const) {
      const r = await s.svc.screenCandidate(c.id, rec, AGENT);
      expect(r.status).toBe('screened');
      expect(r.recommendation).toBe(rec);
    }
    await expect(s.svc.decideOffer(c.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.rejectCandidate(c.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.store.getCandidate(c.id))?.status).toBe('screened');
  });

  it('oferta: agent tylko proponuje (inbox intent.hr.offer), zatrudnienie dopiero po decyzji czlowieka', async () => {
    const s = setup();
    const { c } = await candidate(s);
    await expect(s.svc.proposeOffer(c.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.screenCandidate(c.id, 'advance', AGENT);
    await s.svc.proposeOffer(c.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: HR_OFFER_INTENT, requiresContentPreview: true });
    expect(JSON.stringify(s.inbox.items[0])).not.toContain(PERSON);
    expect((await s.store.getCandidate(c.id))?.status).toBe('offer_proposed');
    await expect(s.svc.proposeOffer(c.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.svc.decideOffer(c.id, true, HR)).status).toBe('hired');
  });

  it('rozmowa idempotentna po (kandydat, termin)', async () => {
    const s = setup();
    const { c } = await candidate(s);
    const a = await s.svc.scheduleInterview(c.id, '2026-12-10T09:00:00Z', HR);
    const b = await s.svc.scheduleInterview(c.id, '2026-12-10T09:00:00Z', HR);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(s.store.interviews.size).toBe(1);
    await expect(s.svc.scheduleInterview(c.id, 'nie-data', HR)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('HR: retencja i RODO', () => {
  it('kandydat po retencji jest anonimizowany, zatrudniony zostaje', async () => {
    const s = setup();
    const { c } = await candidate(s);
    const { c: hired } = await candidate(s, '22222222-2222-4222-8222-222222222222');
    await s.svc.screenCandidate(hired.id, 'advance', AGENT);
    await s.svc.proposeOffer(hired.id, AGENT);
    await s.svc.decideOffer(hired.id, true, HR);
    s.clock.advance(179 * DAY);
    expect(await s.svc.runRetention()).toBe(0);
    s.clock.advance(2 * DAY);
    expect(await s.svc.runRetention()).toBe(1);
    const after = await s.store.getCandidate(c.id);
    expect(after).toMatchObject({ status: 'anonymized', personRef: null, recommendation: null });
    expect(after?.anonymizedAt).not.toBeNull();
    expect((await s.store.getCandidate(hired.id))?.status).toBe('hired');
    expect(await s.svc.runRetention()).toBe(0);
  });

  it('odrzucony kandydat niewidoczny dla agentow sprzedazy, a po retencji bez danych', async () => {
    const s = setup();
    const { c } = await candidate(s);
    await s.svc.rejectCandidate(c.id, HR);
    expect(await s.svc.candidateForAgent('sales', c.id)).toBeUndefined();
    expect(await s.svc.candidateForAgent('crm', c.id)).toBeUndefined();
    expect((await s.svc.candidateForAgent('hr', c.id))?.status).toBe('rejected');
    s.clock.advance(181 * DAY);
    await s.svc.runRetention();
    expect((await s.store.getCandidate(c.id))?.personRef).toBeNull();
  });

  it('przekrojowo: wniosek RODO o usuniecie czyści kandydata, checkliste i urlopy', async () => {
    const s = setup();
    const { c } = await candidate(s);
    await s.svc.startOnboarding(PERSON, HR);
    await s.svc.requestLeave({ personId: PERSON, fromDate: '2026-12-20', toDate: '2026-12-24' }, { kind: 'human', id: PERSON });
    const res = await s.svc.eraseSubject(PERSON, HR);
    expect(res.candidates).toBe(1);
    expect(res.records).toBe(4);
    expect(await s.store.getCandidate(c.id)).toMatchObject({ status: 'anonymized', personRef: null });
    expect(await s.store.listOnboarding(PERSON)).toEqual([]);
    expect(s.store.leaves.size).toBe(0);
    expect(JSON.stringify(s.audit.entries.at(-1))).not.toContain(PERSON);
    await expect(s.svc.screenCandidate(c.id, 'advance', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('HR: onboarding i urlopy', () => {
  it('checklista (konta, sprzedaz sprzetu, szkolenia) powstaje raz', async () => {
    const s = setup();
    const a = await s.svc.startOnboarding(PERSON, HR);
    const b = await s.svc.startOnboarding(PERSON, HR);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(a.rows.map((r) => r.item).sort()).toEqual(['accounts', 'equipment_sale', 'trainings']);
    expect((await s.svc.completeOnboardingItem(PERSON, 'accounts', HR)).status).toBe('done');
  });

  it('urlop: idempotentny wniosek, zatwierdza tylko czlowiek inny niz wnioskujacy', async () => {
    const s = setup();
    const req = { personId: PERSON, fromDate: '2026-12-20', toDate: '2026-12-24' };
    const a = await s.svc.requestLeave(req, HR);
    expect((await s.svc.requestLeave(req, HR)).created).toBe(false);
    await expect(s.svc.requestLeave({ ...req, toDate: '2026-12-01' }, HR)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.approveLeave(a.leave.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.approveLeave(a.leave.id, true, { kind: 'human', id: PERSON })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.approveLeave(a.leave.id, true, HR)).status).toBe('approved');
    await expect(s.svc.approveLeave(a.leave.id, false, HR)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('HR: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany HR_ENABLED=1, retencja z env', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isHrEnabled({})).toBe(false);
    expect(createHr({ ...base, env: {} })).toBeUndefined();
    expect(createHr({ ...base, env: { HR_ENABLED: '1' } })?.service).toBeInstanceOf(HrService);
    expect(parseHrRetentionDays({ HR_RETENTION_DAYS: '90' })).toBe(90);
    expect(parseHrRetentionDays({ HR_RETENTION_DAYS: '99999' })).toBe(180);
  });

  it('proces ma dokladnie jeden krok approval na intent.hr.offer; agenci tylko z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/hr-recruitment.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: HR_OFFER_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    for (const f of ['recruiter', 'onboarding-agent']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/hr/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
