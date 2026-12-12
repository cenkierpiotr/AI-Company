import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { FakeClock } from '@acos/testing';
import { buildApp } from '../../src/app.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { CrmError, CrmService, FakeMailDraftPort, OFFER_SEND_INTENT } from '../../src/crm/service.js';
import { InMemoryCrmStore } from '../../src/crm/store.js';
import { registerCrmRoutes } from '../../src/crm/routes.js';
import { wireCrm } from '../../src/crm/wire.js';

const ROOT = resolve(__dirname, '../../../..');
const HUMAN = { kind: 'human', id: '11111111-1111-4111-8111-111111111111' } as const;
const AGENT = { kind: 'agent', id: 'sales-offer-drafter' } as const;
const PII = '22222222-2222-4222-8222-222222222222';

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T09:00:00Z'));
  const store = new InMemoryCrmStore();
  const inbox = new FakeInboxSink();
  const mail = new FakeMailDraftPort();
  const audit = new FakeAuditSink();
  const svc = new CrmService({ store, clock, inbox, mail, audit });
  return { clock, store, inbox, mail, audit, svc };
}

async function seed(s: ReturnType<typeof setup>, subjectId = '33333333-3333-4333-8333-333333333333') {
  const company = await s.svc.upsertCompany({ name: 'Lumera Sp. z o.o.', nip: '526-025-09-95' });
  const contact = await s.svc.upsertContact({ companyId: company.id, subjectId, piiRef: PII });
  return { company, contact };
}

describe('CRM: zgody', () => {
  it('kontakt bez zgody nie jest zwracany przez listContactsWithConsent(marketing)', async () => {
    const s = setup();
    const { contact } = await seed(s);
    expect(await s.svc.listContactsWithConsent('marketing')).toEqual([]);
    await s.svc.recordConsent(contact.id, 'marketing', true);
    expect((await s.svc.listContactsWithConsent('marketing')).map((c) => c.contactId)).toEqual([contact.id]);
  });

  it('zgoda na sales nie daje zgody na marketing (cele rozdzielne)', async () => {
    const s = setup();
    const { contact } = await seed(s);
    await s.svc.recordConsent(contact.id, 'sales', true);
    expect(await s.svc.listContactsWithConsent('marketing')).toEqual([]);
  });

  it('wypis cofa zgodę natychmiast, także przy tym samym znaczniku czasu', async () => {
    const s = setup();
    const { contact } = await seed(s);
    const at = s.clock.now().toISOString();
    await s.svc.recordConsent(contact.id, 'marketing', true, at);
    await s.svc.recordConsent(contact.id, 'marketing', false, at);
    expect(await s.svc.listContactsWithConsent('marketing')).toEqual([]);
    await s.svc.recordConsent(contact.id, 'marketing', true);
    expect(await s.svc.listContactsWithConsent('marketing')).toHaveLength(1);
  });

  it('zgoda dla nieistniejącego kontaktu jest odrzucona', async () => {
    const s = setup();
    await expect(s.svc.recordConsent('nie-ma', 'marketing', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('CRM: deal i oferta', () => {
  it('to samo zapytanie dwa razy daje jeden deal i jeden szkic oferty (idempotencja)', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    const a = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'lead-1' });
    const b = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'lead-1' });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.deal.id).toBe(a.deal.id);
    const o1 = await s.svc.draftOffer(a.deal.id);
    const o2 = await s.svc.draftOffer(a.deal.id);
    expect(o2.offer.id).toBe(o1.offer.id);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: OFFER_SEND_INTENT, requiresContentPreview: true });
  });

  it('szkic oferty nic nie wysyła: brak szkicu maila przed decyzją', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    expect(offer.status).toBe('awaiting_approval');
    expect(s.mail.drafts).toHaveLength(0);
  });

  it('agent nie może zatwierdzić oferty (wysyłka poza zatwierdzeniem zablokowana)', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    await s.svc.recordConsent(contact.id, 'sales', true);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    await expect(s.svc.decideOffer(offer.id, AGENT, true)).rejects.toMatchObject({ code: 'FORBIDDEN_ACTOR' });
    expect(s.mail.drafts).toHaveLength(0);
    expect((await s.store.getOffer(offer.id))?.status).toBe('awaiting_approval');
  });

  it('zatwierdzenie człowieka tworzy wyłącznie szkic maila w bramce email-out, drugi raz BAD_STATE', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    await s.svc.recordConsent(contact.id, 'sales', true);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    const done = await s.svc.decideOffer(offer.id, HUMAN, true);
    expect(done.status).toBe('mail_drafted');
    expect(done.decidedBy).toBe(HUMAN.id);
    expect(s.mail.drafts).toHaveLength(1);
    await expect(s.svc.decideOffer(offer.id, HUMAN, true)).rejects.toMatchObject({ code: 'BAD_STATE' });
    expect(s.mail.drafts).toHaveLength(1);
    expect(s.audit.entries.map((e) => e.action)).toContain('crm.offer.approved');
  });

  it('brak aktualnej zgody sales blokuje zatwierdzenie (wypis po szkicu)', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    await s.svc.recordConsent(contact.id, 'sales', true);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    await s.svc.recordConsent(contact.id, 'sales', false);
    await expect(s.svc.decideOffer(offer.id, HUMAN, true)).rejects.toBeInstanceOf(CrmError);
    expect(s.mail.drafts).toHaveLength(0);
  });

  it('odrzucenie nie tworzy szkicu maila', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    expect((await s.svc.decideOffer(offer.id, HUMAN, false)).status).toBe('rejected');
    expect(s.mail.drafts).toHaveLength(0);
  });

  it('serwis nie ma metody wysyłki (tylko draft)', () => {
    const s = setup();
    const names = Object.getOwnPropertyNames(Object.getPrototypeOf(s.svc)).concat(Object.getOwnPropertyNames(Object.getPrototypeOf(s.mail)));
    expect(names.filter((n) => /^send|^deliver|^dispatch/i.test(n))).toEqual([]);
  });

  it('treść szkicu bez cen i walut', async () => {
    const s = setup();
    const { company, contact } = await seed(s);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    const { offer } = await s.svc.draftOffer(deal.id);
    expect(offer.body).not.toMatch(/\d+\s*(zł|PLN|EUR|USD|€|\$)|cena/i);
  });
});

describe('CRM: RODO', () => {
  it('usunięcie podmiotu kasuje kontakt, zgody, deale i oferty', async () => {
    const s = setup();
    const subject = '44444444-4444-4444-8444-444444444444';
    const { company, contact } = await seed(s, subject);
    await s.svc.recordConsent(contact.id, 'marketing', true);
    const { deal } = await s.svc.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: 'k' });
    await s.svc.draftOffer(deal.id);
    expect(await s.svc.eraseSubject(subject)).toBe(1);
    expect(await s.svc.listContactsWithConsent('marketing')).toEqual([]);
    expect(s.store.contacts.size + s.store.deals.size + s.store.offers.size + s.store.consents.length).toBe(0);
  });
});

describe('CRM: trasy /api/v1/crm', () => {
  const mk = (role: 'admin' | 'approver' | 'viewer' | 'compliance' | null) => {
    const s = setup();
    const app = buildApp({
      checks: { postgres: async () => undefined, nats: async () => undefined },
      register: (a) => registerCrmRoutes(a, { service: s.svc, authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) }),
    });
    return { app, s };
  };
  it('401 bez uwierzytelnienia, 403 dla viewer przy zapisie i compliance przy odczycie', async () => {
    expect((await mk(null).app.inject({ method: 'GET', url: '/api/v1/crm/contacts?consent=marketing' })).statusCode).toBe(401);
    expect((await mk('viewer').app.inject({ method: 'POST', url: '/api/v1/crm/companies', payload: { name: 'X' } })).statusCode).toBe(403);
    expect((await mk('compliance').app.inject({ method: 'GET', url: '/api/v1/crm/contacts?consent=marketing' })).statusCode).toBe(403);
  });
  it('pełny przepływ: firma, kontakt, zgoda, lista, deal, szkic, zatwierdzenie', async () => {
    const { app, s } = mk('approver');
    const c = (await app.inject({ method: 'POST', url: '/api/v1/crm/companies', payload: { name: 'Lumera' } })).json();
    const k = (await app.inject({ method: 'POST', url: '/api/v1/crm/contacts', payload: { companyId: c.id, subjectId: 's-1', piiRef: PII } })).json();
    expect((await app.inject({ method: 'GET', url: '/api/v1/crm/contacts?consent=marketing' })).json().items).toEqual([]);
    await app.inject({ method: 'POST', url: `/api/v1/crm/contacts/${k.id}/consents`, payload: { purpose: 'sales', granted: true } });
    const d = (await app.inject({ method: 'POST', url: '/api/v1/crm/deals', payload: { companyId: c.id, contactId: k.id, idempotencyKey: 'x' } })).json();
    const o = (await app.inject({ method: 'POST', url: `/api/v1/crm/deals/${d.deal.id}/offer-draft` })).json();
    const r = await app.inject({ method: 'POST', url: `/api/v1/crm/offers/${o.offer.id}/approve` });
    expect(r.statusCode).toBe(200);
    expect(s.mail.drafts).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: `/api/v1/crm/offers/${o.offer.id}/approve` })).statusCode).toBe(409);
  });
  it('erase tylko admin; zły cel zgody 400', async () => {
    expect((await mk('approver').app.inject({ method: 'POST', url: '/api/v1/crm/subjects/s/erase' })).statusCode).toBe(403);
    expect((await mk('admin').app.inject({ method: 'POST', url: '/api/v1/crm/subjects/s/erase' })).statusCode).toBe(200);
    expect((await mk('approver').app.inject({ method: 'GET', url: '/api/v1/crm/contacts?consent=xyz' })).statusCode).toBe(400);
  });
});

describe('CRM: wire i manifesty', () => {
  it('wireCrm składa serwis z magazynem w pamięci', async () => {
    const s = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, store: new InMemoryCrmStore() };
    expect(wireCrm({ ...base, env: {} })).toBeUndefined();
    const w = wireCrm({ ...base, env: { CRM_ENABLED: '1' } });
    expect(await w?.service.listContactsWithConsent('marketing')).toEqual([]);
  });
  it('proces sales-lead ma dokładnie jeden krok approval, a agenci tylko z allowlisty narzędzi', () => {
    const proc = parse(readFileSync(join(ROOT, 'processes/sales-lead.yaml'), 'utf8')) as { steps: { kind: string; agent?: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([expect.objectContaining({ intent_type: 'intent.offer.send' })]);
    const allowed = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
    const dir = join(ROOT, 'agents/sales');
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
