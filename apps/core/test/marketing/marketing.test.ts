import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { FakeClock } from '@acos/testing';
import { buildApp } from '../../src/app.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { CrmService, FakeMailDraftPort } from '../../src/crm/service.js';
import { InMemoryCrmStore } from '../../src/crm/store.js';
import { CAMPAIGN_SEND_INTENT, FakeCampaignSendPort, MarketingService, checkContent } from '../../src/marketing/service.js';
import { InMemoryMarketingStore } from '../../src/marketing/store.js';
import { registerMarketingRoutes } from '../../src/marketing/routes.js';
import { wireMarketing } from '../../src/marketing/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN = { kind: 'human', id: '11111111-1111-4111-8111-111111111111' } as const;
const AGENT = { kind: 'agent', id: 'campaign-drafter' } as const;
const PII = '22222222-2222-4222-8222-222222222222';
const GOOD_BODY = 'Szanowni Państwo, zapraszamy na spotkanie o nowościach w Lumera. Aby się wypisać z listy, odpowiedz na tę wiadomość.';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T09:00:00Z'));
  const inbox = new FakeInboxSink();
  const crmStore = new InMemoryCrmStore();
  const crm = new CrmService({ store: crmStore, clock, inbox: new FakeInboxSink(), mail: new FakeMailDraftPort() });
  const store = new InMemoryMarketingStore();
  const send = new FakeCampaignSendPort();
  const audit = new FakeAuditSink();
  const svc = new MarketingService({ store, crm, clock, inbox, send, audit });
  return { clock, inbox, crm, crmStore, store, send, audit, svc };
}

async function contact(s: ReturnType<typeof setup>, n: number, marketing: boolean | null) {
  const company = await s.crm.upsertCompany({ name: `Lumera ${n}` });
  const c = await s.crm.upsertContact({ companyId: company.id, subjectId: `00000000-0000-4000-8000-00000000000${n}`, piiRef: PII });
  if (marketing !== null) await s.crm.recordConsent(c.id, 'marketing', marketing);
  return c;
}

async function readyCampaign(s: ReturnType<typeof setup>) {
  const camp = await s.svc.createCampaign({ name: 'Nowości', subject: 'Nowości Lumera', body: GOOD_BODY });
  await s.svc.selectAudience(camp.id);
  expect((await s.svc.checkCompliance(camp.id)).ok).toBe(true);
  return camp;
}

describe('marketing: odbiorcy (zgody z prawdziwego CrmService)', () => {
  it('kontakt bez zgody, z cofniętą zgodą lub z wypisem nigdy nie trafia do grupy odbiorców', async () => {
    const s = setup();
    const ok = await contact(s, 1, true);
    await contact(s, 2, null);
    const revoked = await contact(s, 3, true);
    await s.crm.recordConsent(revoked.id, 'marketing', false);
    const unsub = await contact(s, 4, true);
    await s.svc.recordUnsubscribe(unsub.id);
    const camp = await s.svc.createCampaign({ name: 'K', subject: 'T', body: GOOD_BODY });
    const aud = await s.svc.selectAudience(camp.id);
    expect(aud.map((a) => a.contactId)).toEqual([ok.id]);
    expect(await s.store.audience(camp.id)).toEqual([ok.id]);
  });

  it('wypis przez marketing cofa zgodę w CRM i blokuje ponowne dodanie bez nowej zgody', async () => {
    const s = setup();
    const c = await contact(s, 1, true);
    await s.svc.recordUnsubscribe(c.id);
    expect(await s.crm.listContactsWithConsent('marketing')).toEqual([]);
    // Nowa zgoda w CRM nadal nie wystarcza, dopóki kontakt jest na liście supresji marketingu.
    await s.crm.recordConsent(c.id, 'marketing', true);
    const camp = await s.svc.createCampaign({ name: 'K', subject: 'T', body: GOOD_BODY });
    expect(await s.svc.selectAudience(camp.id)).toEqual([]);
  });
});

describe('marketing: kontrola zgodności', () => {
  it('brak wypisu, obietnica bez pokrycia, cena i pusta treść są wykrywane', () => {
    expect(checkContent('T', 'Zapraszamy.').issues.map((i) => i.code)).toContain('NO_UNSUBSCRIBE');
    expect(checkContent('T', `${GOOD_BODY} Gwarantujemy sukces.`).issues.map((i) => i.code)).toContain('UNSUPPORTED_CLAIM');
    expect(checkContent('T', `${GOOD_BODY} Oferta za 99 zł.`).issues.map((i) => i.code)).toContain('PRICE_IN_TEXT');
    expect(checkContent('', '').issues.map((i) => i.code)).toContain('EMPTY');
    expect(checkContent('Nowości', GOOD_BODY)).toEqual({ ok: true, issues: [] });
  });

  it('kampania niezgodna nie przechodzi do zatwierdzenia', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await s.svc.createCampaign({ name: 'K', subject: 'T', body: 'Gwarantujemy 100% sukcesu.' });
    await s.svc.selectAudience(camp.id);
    expect((await s.svc.checkCompliance(camp.id)).ok).toBe(false);
    await expect(s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z')).rejects.toMatchObject({ code: 'NOT_COMPLIANT' });
    expect(s.inbox.items).toHaveLength(0);
  });

  it('zmiana treści po kontroli unieważnia wynik', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await readyCampaign(s);
    await s.svc.editContent(camp.id, { subject: 'T', body: 'Bez wypisu.' });
    await expect(s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z')).rejects.toMatchObject({ code: 'NOT_COMPLIANT' });
  });
});

describe('marketing: wysyłka tylko po zatwierdzeniu człowieka', () => {
  it('scheduleSend kieruje do skrzynki decyzji intent.campaign.send i niczego nie wysyła', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await readyCampaign(s);
    const sched = await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    expect(sched.status).toBe('awaiting_approval');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: CAMPAIGN_SEND_INTENT, requiresContentPreview: true });
    expect(s.send.batches).toHaveLength(0);
  });

  it('dispatch bez zatwierdzenia jest odrzucony (szkic i oczekująca)', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await readyCampaign(s);
    await expect(s.svc.dispatch(camp.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await expect(s.svc.dispatch(camp.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(s.send.batches).toHaveLength(0);
  });

  it('agent nie może zatwierdzić kampanii', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await expect(s.svc.decideSend(camp.id, AGENT, true)).rejects.toMatchObject({ code: 'FORBIDDEN_ACTOR' });
    await expect(s.svc.dispatch(camp.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
  });

  it('odrzucona kampania nie jest wysyłana; podwójna decyzja to BAD_STATE', async () => {
    const s = setup();
    await contact(s, 1, true);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    expect((await s.svc.decideSend(camp.id, HUMAN, false)).status).toBe('rejected');
    await expect(s.svc.decideSend(camp.id, HUMAN, true)).rejects.toMatchObject({ code: 'BAD_STATE' });
    await expect(s.svc.dispatch(camp.id)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
  });

  it('zatwierdzona kampania: jedna partia szkicu, drugi dispatch to BAD_STATE (idempotencja)', async () => {
    const s = setup();
    const c = await contact(s, 1, true);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await s.svc.decideSend(camp.id, HUMAN, true);
    const out = await s.svc.dispatch(camp.id);
    expect(out.recipients).toBe(1);
    expect(s.send.batches).toHaveLength(1);
    expect(s.send.batches[0]!.recipients.map((r) => r.contactId)).toEqual([c.id]);
    await expect(s.svc.dispatch(camp.id)).rejects.toMatchObject({ code: 'BAD_STATE' });
    expect(s.send.batches).toHaveLength(1);
  });

  it('wypis po zatwierdzeniu wyłącza kontakt z partii w chwili dispatch; brak odbiorców blokuje', async () => {
    const s = setup();
    const a = await contact(s, 1, true);
    const b = await contact(s, 2, true);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await s.svc.decideSend(camp.id, HUMAN, true);
    await s.svc.recordUnsubscribe(a.id);
    const out = await s.svc.dispatch(camp.id);
    expect(out.recipients).toBe(1);
    expect(s.send.batches[0]!.recipients.map((r) => r.contactId)).toEqual([b.id]);

    const s2 = setup();
    const only = await contact(s2, 1, true);
    const camp2 = await readyCampaign(s2);
    await s2.svc.scheduleSend(camp2.id, '2026-12-10T08:00:00Z');
    await s2.svc.decideSend(camp2.id, HUMAN, true);
    await s2.crm.recordConsent(only.id, 'marketing', false);
    await expect(s2.svc.dispatch(camp2.id)).rejects.toMatchObject({ code: 'NO_AUDIENCE' });
    expect(s2.send.batches).toHaveLength(0);
  });

  it('pusta grupa odbiorców blokuje zgłoszenie do zatwierdzenia', async () => {
    const s = setup();
    await contact(s, 1, null);
    const camp = await readyCampaign(s);
    await expect(s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z')).rejects.toMatchObject({ code: 'NO_AUDIENCE' });
  });

  it('serwis i port nie mają metody wysyłki bezpośredniej (tylko draft)', () => {
    const s = setup();
    const names = [...Object.getOwnPropertyNames(Object.getPrototypeOf(s.svc)), ...Object.getOwnPropertyNames(Object.getPrototypeOf(s.send))];
    expect(names.filter((n) => /^send|^deliver|^transmit/i.test(n))).toEqual([]);
  });
});

describe('marketing: odpowiedzi i metryki', () => {
  it('liczy odpowiedzi idempotentnie, przyjmuje tylko od odbiorców, unsubscribe wypisuje', async () => {
    const s = setup();
    const a = await contact(s, 1, true);
    const b = await contact(s, 2, true);
    const outsider = await contact(s, 3, null);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await s.svc.decideSend(camp.id, HUMAN, true);
    await s.svc.dispatch(camp.id);
    expect(await s.svc.recordResponse(camp.id, a.id, 'reply')).toBe(true);
    expect(await s.svc.recordResponse(camp.id, a.id, 'reply')).toBe(false);
    await s.svc.recordResponse(camp.id, a.id, 'open');
    await s.svc.recordResponse(camp.id, b.id, 'unsubscribe');
    await expect(s.svc.recordResponse(camp.id, outsider.id, 'open')).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(await s.crm.listContactsWithConsent('marketing').then((l) => l.map((x) => x.contactId))).toEqual([a.id]);
    const m = await s.svc.metrics(camp.id);
    expect(m).toMatchObject({ audience: 2, dispatched: 2, open: 1, reply: 1, unsubscribe: 1, click: 0, replyRateBp: 5000 });
  });
});

describe('RODO (przekrojowo CRM + marketing)', () => {
  it('wniosek o usunięcie osoby: znika z CRM i z marketingu (odbiorcy, odpowiedzi, supresja)', async () => {
    const s = setup();
    const subject = '00000000-0000-4000-8000-000000000001';
    const c = await contact(s, 1, true);
    const other = await contact(s, 2, true);
    const camp = await readyCampaign(s);
    await s.svc.scheduleSend(camp.id, '2026-12-10T08:00:00Z');
    await s.svc.decideSend(camp.id, HUMAN, true);
    await s.svc.dispatch(camp.id);
    await s.svc.recordResponse(camp.id, c.id, 'open');
    await s.svc.recordUnsubscribe(c.id);

    expect(await s.crm.eraseSubject(subject)).toBe(1);
    await s.svc.eraseContact(c.id);

    expect(await s.crm.listContactsWithConsent('marketing').then((l) => l.map((x) => x.contactId))).toEqual([other.id]);
    expect(await s.store.audience(camp.id)).toEqual([other.id]);
    expect(s.store.responses.filter((r) => r.contactId === c.id)).toEqual([]);
    expect(s.store.unsubs.has(c.id)).toBe(false);
    expect(s.crmStore.contacts.has(c.id)).toBe(false);
  });

  it('nawet bez czyszczenia marketingu usunięty kontakt nie trafia do nowej kampanii', async () => {
    const s = setup();
    const subject = '00000000-0000-4000-8000-000000000001';
    await contact(s, 1, true);
    await s.crm.eraseSubject(subject);
    const camp = await s.svc.createCampaign({ name: 'K', subject: 'T', body: GOOD_BODY });
    expect(await s.svc.selectAudience(camp.id)).toEqual([]);
  });
});

describe('marketing: trasy /api/v1/marketing', () => {
  const mk = (role: 'admin' | 'approver' | 'viewer' | 'compliance' | null) => {
    const s = setup();
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) => registerMarketingRoutes(a, { service: s.svc, authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) }),
    });
    return { app, s };
  };
  it('401, 403 dla viewer (zapis) i compliance (odczyt)', async () => {
    expect((await mk(null).app.inject({ method: 'GET', url: '/api/v1/marketing/campaigns/x/metrics' })).statusCode).toBe(401);
    expect((await mk('viewer').app.inject({ method: 'POST', url: '/api/v1/marketing/campaigns', payload: { name: 'a', subject: 'b', body: 'c' } })).statusCode).toBe(403);
    expect((await mk('compliance').app.inject({ method: 'GET', url: '/api/v1/marketing/campaigns/x/metrics' })).statusCode).toBe(403);
  });
  it('przepływ HTTP: dispatch przed zatwierdzeniem 409, po zatwierdzeniu 200', async () => {
    const { app, s } = mk('approver');
    await contact(s, 1, true);
    const camp = (await app.inject({ method: 'POST', url: '/api/v1/marketing/campaigns', payload: { name: 'N', subject: 'T', body: GOOD_BODY } })).json();
    await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/audience` });
    expect((await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/compliance` })).json().ok).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/schedule`, payload: { sendAt: '2026-12-10T08:00:00Z' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/dispatch` })).statusCode).toBe(409);
    expect((await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/approve` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/api/v1/marketing/campaigns/${camp.id}/dispatch` })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/marketing/campaigns/${camp.id}/metrics` })).json().dispatched).toBe(1);
  });
});

describe('marketing: wire i manifesty', () => {
  it('wireMarketing składa serwis z prawdziwym CrmService', async () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, crm: s.crm, store: new InMemoryMarketingStore() };
    expect(wireMarketing({ ...base, env: {} })).toBeUndefined();
    const service = wireMarketing({ ...base, env: { MARKETING_ENABLED: '1' } })!.service;
    const camp = await service.createCampaign({ name: 'K', subject: 'T', body: GOOD_BODY });
    expect(await service.selectAudience(camp.id)).toEqual([]);
  });
  it('proces ma dokładnie jeden krok approval, agenci tylko z allowlisty narzędzi', () => {
    const proc = parse(readFileSync(join(ROOT, 'processes/marketing-campaign.yaml'), 'utf8')) as { steps: { kind: string; agent?: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([expect.objectContaining({ intent_type: CAMPAIGN_SEND_INTENT })]);
    const allowed = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
    const dir = join(ROOT, 'agents/marketing');
    const names = new Set<string>();
    for (const f of readdirSync(dir)) {
      const a = parse(readFileSync(join(dir, f), 'utf8')) as { name: string; max_autonomy: number; tools: string[] };
      names.add(a.name);
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allowed.has(t)).toBe(true);
    }
    for (const st of proc.steps) if (st.agent) expect(names.has(st.agent)).toBe(true);
  });
});
