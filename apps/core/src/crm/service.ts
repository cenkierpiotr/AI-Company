import { createHash } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { CrmStore } from './store.js';
import type { Company, ConsentPurpose, Contact, ContactRef, CrmActor, Deal, OfferDraft } from './types.js';
import { CONSENT_PURPOSES } from './types.js';

/** Typ intencji zatwierdzenia oferty (krok approval procesu sales-lead). */
export const OFFER_SEND_INTENT = ['intent', 'offer', 'send'].join('.'); // typ intencji (nie temat NATS)
export const OFFER_AGENT_ID = 'sales-offer-drafter';

export type CrmErrorCode = 'NOT_FOUND' | 'FORBIDDEN_ACTOR' | 'BAD_STATE' | 'NO_CONSENT' | 'BAD_INPUT';
export class CrmError extends Error {
  constructor(
    readonly code: CrmErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CrmError';
  }
}

/**
 * Port bramki email-out. Wylacznie tryb DRAFT: szkic maila trafia do bramki, ktora sama wymaga flag
 * zgodnosci (DPIA/DPA/execute). CRM nie ma metody wysylki, wiec wysylka z poziomu CRM jest niemozliwa.
 */
export interface MailDraftPort {
  draft(d: { contactId: string; subject: string; body: string; offerId: string }): Promise<{ draftId: string }>;
}

export class FakeMailDraftPort implements MailDraftPort {
  readonly drafts: { contactId: string; subject: string; body: string; offerId: string }[] = [];
  async draft(d: { contactId: string; subject: string; body: string; offerId: string }): Promise<{ draftId: string }> {
    this.drafts.push(d);
    return { draftId: `draft-${this.drafts.length}` };
  }
}

/** Generator tresci szkicu oferty (LLM poza rdzeniem; domyslnie szablon bez cen). */
export type OfferWriter = (ctx: { company: Company; deal: Deal }) => Promise<string>;

export const defaultOfferWriter: OfferWriter = async ({ company }) =>
  `Szanowni Państwo z ${company.name}, dziękujemy za zapytanie. Przygotowaliśmy propozycję współpracy dopasowaną do Państwa potrzeb. Szczegóły omówimy na spotkaniu.`;

export interface CrmServiceDeps {
  store: CrmStore;
  clock: Clock;
  inbox: InboxSink;
  audit?: AuditSink;
  mail: MailDraftPort;
  offerWriter?: OfferWriter;
}

const nipHash = (nip: string): string => createHash('sha256').update(nip.replace(/\D/g, '')).digest('hex');

export class CrmService {
  private readonly writer: OfferWriter;
  constructor(private readonly d: CrmServiceDeps) {
    this.writer = d.offerWriter ?? defaultOfferWriter;
  }

  private now(): string {
    return this.d.clock.now().toISOString();
  }

  async upsertCompany(i: { name: string; nip?: string }): Promise<Company> {
    const name = i.name.trim();
    if (name.length < 1 || name.length > 200) throw new CrmError('BAD_INPUT', 'Nazwa firmy: 1-200 znaków.');
    return this.d.store.upsertCompany({ name, nipHash: i.nip ? nipHash(i.nip) : null, at: this.now() });
  }

  async upsertContact(i: { companyId: string; subjectId: string; piiRef: string }): Promise<Contact> {
    return this.d.store.upsertContact({ ...i, at: this.now() });
  }

  /** Dziennik zgod: kazdy wpis dopisywany; wypis (granted=false) dziala natychmiast. */
  async recordConsent(contactId: string, purpose: ConsentPurpose, granted: boolean, at?: string, actor: CrmActor = { kind: 'human', id: 'system' }): Promise<void> {
    if (!CONSENT_PURPOSES.includes(purpose)) throw new CrmError('BAD_INPUT', 'Nieznany cel zgody.');
    if (!(await this.d.store.getContact(contactId))) throw new CrmError('NOT_FOUND', 'Brak kontaktu.');
    await this.d.store.appendConsent({ contactId, purpose, granted, at: at ?? this.now() });
    await this.audit(actor, granted ? 'crm.consent.granted' : 'crm.consent.revoked', { purpose, contact_id: contactId });
  }

  /** Tylko kontakty z aktualna zgoda na dany cel; brak wpisu lub wypis = nieobecny. */
  async listContactsWithConsent(purpose: ConsentPurpose): Promise<ContactRef[]> {
    return this.d.store.contactsWithConsent(purpose);
  }

  async getCompany(id: string): Promise<Company | null> {
    return this.d.store.getCompany(id);
  }

  async getDeal(id: string): Promise<Deal | null> {
    return this.d.store.getDeal(id);
  }

  /** Idempotentne po kluczu (to samo zapytanie dwa razy = jeden deal). */
  async createDeal(i: { companyId: string; contactId: string; idempotencyKey: string }): Promise<{ deal: Deal; created: boolean }> {
    if (!(await this.d.store.getContact(i.contactId))) throw new CrmError('NOT_FOUND', 'Brak kontaktu.');
    return this.d.store.createDeal({ ...i, at: this.now() });
  }

  async qualify(dealId: string): Promise<void> {
    const deal = await this.d.store.getDeal(dealId);
    if (!deal) throw new CrmError('NOT_FOUND', 'Brak deala.');
    if (deal.stage === 'new') await this.d.store.setStage(dealId, 'qualified');
  }

  /** Szkic oferty do zatwierdzenia: trafia do skrzynki decyzji; nic nie wychodzi na zewnatrz. Idempotentne. */
  async draftOffer(dealId: string): Promise<{ offer: OfferDraft; created: boolean }> {
    const deal = await this.d.store.getDeal(dealId);
    if (!deal) throw new CrmError('NOT_FOUND', 'Brak deala.');
    const company = await this.d.store.getCompany(deal.companyId);
    if (!company) throw new CrmError('NOT_FOUND', 'Brak firmy.');
    const body = await this.writer({ company, deal });
    const res = await this.d.store.createOffer({ dealId, body, at: this.now() });
    if (res.created) {
      await this.d.store.setStage(dealId, 'offer_drafted');
      await this.d.inbox.enqueue({ intentId: res.offer.id, agentId: OFFER_AGENT_ID, type: OFFER_SEND_INTENT, requiresContentPreview: true, payload: { offerId: res.offer.id, dealId, body }, taint: 'internal' });
    }
    return res;
  }

  /**
   * Decyzja czlowieka. Agent nie moze zatwierdzic. Zatwierdzenie tworzy tylko SZKIC maila w bramce email-out
   * (wysylke wykonuje bramka po flagach zgodnosci), i wymaga aktualnej zgody 'sales' kontaktu.
   */
  async decideOffer(offerId: string, actor: CrmActor, approve: boolean): Promise<OfferDraft> {
    if (actor.kind !== 'human') throw new CrmError('FORBIDDEN_ACTOR', 'Ofertę zatwierdza wyłącznie człowiek.');
    const offer = await this.d.store.getOffer(offerId);
    if (!offer) throw new CrmError('NOT_FOUND', 'Brak oferty.');
    const deal = await this.d.store.getDeal(offer.dealId);
    if (!deal) throw new CrmError('NOT_FOUND', 'Brak deala.');
    if (approve && !(await this.d.store.consentState(deal.contactId, 'sales'))) {
      throw new CrmError('NO_CONSENT', 'Brak aktualnej zgody kontaktu na kontakt handlowy.');
    }
    const decision = { by: actor.id, at: this.now() };
    if (!(await this.d.store.transitionOffer(offerId, 'awaiting_approval', approve ? 'approved' : 'rejected', decision))) {
      throw new CrmError('BAD_STATE', 'Oferta nie oczekuje na decyzję.');
    }
    if (approve) {
      await this.d.store.setStage(deal.id, 'offer_approved');
      await this.d.mail.draft({ contactId: deal.contactId, subject: 'Propozycja współpracy', body: offer.body, offerId });
      await this.d.store.transitionOffer(offerId, 'approved', 'mail_drafted');
    }
    await this.audit(actor, approve ? 'crm.offer.approved' : 'crm.offer.rejected', { offer_id: offerId });
    return (await this.d.store.getOffer(offerId)) as OfferDraft;
  }

  /** RODO: usuniecie osoby z CRM (kontakt, zgody, deale, oferty). */
  async eraseSubject(subjectId: string): Promise<number> {
    const n = await this.d.store.eraseSubject(subjectId);
    await this.audit({ kind: 'human', id: 'system' }, 'crm.subject.erased', { subject_id: subjectId });
    return n;
  }

  private async audit(actor: CrmActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit?.append({ actor: { kind: actor.kind, id: actor.id }, action, meta });
  }
}
