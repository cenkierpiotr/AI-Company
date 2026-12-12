import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { Company, ConsentEntry, ConsentPurpose, Contact, ContactRef, Deal, DealStage, OfferDraft, OfferStatus } from './types.js';

export interface CrmStore {
  upsertCompany(c: { name: string; nipHash: string | null; at: string }): Promise<Company>;
  upsertContact(c: { companyId: string; subjectId: string; piiRef: string; at: string }): Promise<Contact>;
  getContact(id: string): Promise<Contact | null>;
  getCompany(id: string): Promise<Company | null>;
  appendConsent(e: ConsentEntry): Promise<void>;
  /** Aktualny stan zgody: najnowszy wpis; brak wpisu = false (fail closed). */
  consentState(contactId: string, purpose: ConsentPurpose): Promise<boolean>;
  contactsWithConsent(purpose: ConsentPurpose): Promise<ContactRef[]>;
  /** Idempotentnie po kluczu: ten sam klucz zwraca istniejacy deal. */
  createDeal(d: { companyId: string; contactId: string; idempotencyKey: string; at: string }): Promise<{ deal: Deal; created: boolean }>;
  getDeal(id: string): Promise<Deal | null>;
  setStage(dealId: string, stage: DealStage): Promise<void>;
  /** Jeden otwarty szkic na deal: ponowne wywolanie zwraca istniejacy. */
  createOffer(o: { dealId: string; body: string; at: string }): Promise<{ offer: OfferDraft; created: boolean }>;
  getOffer(id: string): Promise<OfferDraft | null>;
  /** Przejscie statusu tylko z oczekiwanego; false gdy status inny (ochrona przed podwojna decyzja). */
  transitionOffer(id: string, from: OfferStatus, to: OfferStatus, decision?: { by: string; at: string }): Promise<boolean>;
  /** RODO: usuwa kontakty podmiotu wraz ze zgodami, dealami i ofertami. Zwraca liczbe usunietych kontaktow. */
  eraseSubject(subjectId: string): Promise<number>;
}

export class InMemoryCrmStore implements CrmStore {
  readonly companies = new Map<string, Company>();
  readonly contacts = new Map<string, Contact>();
  readonly consents: ConsentEntry[] = [];
  readonly deals = new Map<string, Deal>();
  readonly offers = new Map<string, OfferDraft>();

  async upsertCompany(c: { name: string; nipHash: string | null; at: string }): Promise<Company> {
    const hit = [...this.companies.values()].find((x) => (c.nipHash !== null ? x.nipHash === c.nipHash : x.nipHash === null && x.name === c.name));
    if (hit) return hit;
    const company: Company = { id: randomUUID(), name: c.name, nipHash: c.nipHash, createdAt: c.at };
    this.companies.set(company.id, company);
    return company;
  }
  async upsertContact(c: { companyId: string; subjectId: string; piiRef: string; at: string }): Promise<Contact> {
    const hit = [...this.contacts.values()].find((x) => x.companyId === c.companyId && x.subjectId === c.subjectId);
    if (hit) return hit;
    const contact: Contact = { id: randomUUID(), companyId: c.companyId, subjectId: c.subjectId, piiRef: c.piiRef, createdAt: c.at };
    this.contacts.set(contact.id, contact);
    return contact;
  }
  async getContact(id: string): Promise<Contact | null> {
    return this.contacts.get(id) ?? null;
  }
  async getCompany(id: string): Promise<Company | null> {
    return this.companies.get(id) ?? null;
  }
  async appendConsent(e: ConsentEntry): Promise<void> {
    this.consents.push({ ...e });
  }
  private latest(contactId: string, purpose: ConsentPurpose): ConsentEntry | undefined {
    // Najnowszy wg `at`; przy rownym czasie decyduje kolejnosc dopisania (pozniejszy wygrywa), jak seq w bazie.
    let best: ConsentEntry | undefined;
    for (const e of this.consents) {
      if (e.contactId !== contactId || e.purpose !== purpose) continue;
      if (!best || Date.parse(e.at) >= Date.parse(best.at)) best = e;
    }
    return best;
  }
  async consentState(contactId: string, purpose: ConsentPurpose): Promise<boolean> {
    return this.latest(contactId, purpose)?.granted === true;
  }
  async contactsWithConsent(purpose: ConsentPurpose): Promise<ContactRef[]> {
    return [...this.contacts.values()].filter((c) => this.latest(c.id, purpose)?.granted === true).map((c) => ({ contactId: c.id, companyId: c.companyId }));
  }
  async createDeal(d: { companyId: string; contactId: string; idempotencyKey: string; at: string }): Promise<{ deal: Deal; created: boolean }> {
    const hit = [...this.deals.values()].find((x) => x.idempotencyKey === d.idempotencyKey);
    if (hit) return { deal: hit, created: false };
    const deal: Deal = { id: randomUUID(), companyId: d.companyId, contactId: d.contactId, stage: 'new', idempotencyKey: d.idempotencyKey, createdAt: d.at };
    this.deals.set(deal.id, deal);
    return { deal, created: true };
  }
  async getDeal(id: string): Promise<Deal | null> {
    return this.deals.get(id) ?? null;
  }
  async setStage(dealId: string, stage: DealStage): Promise<void> {
    const d = this.deals.get(dealId);
    if (d) this.deals.set(dealId, { ...d, stage });
  }
  async createOffer(o: { dealId: string; body: string; at: string }): Promise<{ offer: OfferDraft; created: boolean }> {
    const open = [...this.offers.values()].find((x) => x.dealId === o.dealId && (x.status === 'awaiting_approval' || x.status === 'approved'));
    if (open) return { offer: open, created: false };
    const offer: OfferDraft = { id: randomUUID(), dealId: o.dealId, body: o.body, status: 'awaiting_approval', decidedBy: null, decidedAt: null, createdAt: o.at };
    this.offers.set(offer.id, offer);
    return { offer, created: true };
  }
  async getOffer(id: string): Promise<OfferDraft | null> {
    return this.offers.get(id) ?? null;
  }
  async transitionOffer(id: string, from: OfferStatus, to: OfferStatus, decision?: { by: string; at: string }): Promise<boolean> {
    const o = this.offers.get(id);
    if (!o || o.status !== from) return false;
    this.offers.set(id, { ...o, status: to, ...(decision ? { decidedBy: decision.by, decidedAt: decision.at } : {}) });
    return true;
  }
  async eraseSubject(subjectId: string): Promise<number> {
    const ids = [...this.contacts.values()].filter((c) => c.subjectId === subjectId).map((c) => c.id);
    for (const id of ids) {
      this.contacts.delete(id);
      for (const [did, d] of this.deals) {
        if (d.contactId !== id) continue;
        this.deals.delete(did);
        for (const [oid, o] of this.offers) if (o.dealId === did) this.offers.delete(oid);
      }
    }
    const gone = new Set(ids);
    for (let i = this.consents.length - 1; i >= 0; i--) if (gone.has(this.consents[i]!.contactId)) this.consents.splice(i, 1);
    return ids.length;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const nullable = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toCompany = (r: Record<string, unknown>): Company => ({ id: String(r['id']), name: String(r['name']), nipHash: nullable(r['nip_hash']), createdAt: iso(r['created_at']) });
const toContact = (r: Record<string, unknown>): Contact => ({ id: String(r['id']), companyId: String(r['company_id']), subjectId: String(r['subject_id']), piiRef: String(r['pii_ref']), createdAt: iso(r['created_at']) });
const toDeal = (r: Record<string, unknown>): Deal => ({ id: String(r['id']), companyId: String(r['company_id']), contactId: String(r['contact_id']), stage: String(r['stage']) as DealStage, idempotencyKey: String(r['idempotency_key']), createdAt: iso(r['created_at']) });
const toOffer = (r: Record<string, unknown>): OfferDraft => ({
  id: String(r['id']),
  dealId: String(r['deal_id']),
  body: String(r['body']),
  status: String(r['status']) as OfferStatus,
  decidedBy: nullable(r['decided_by']),
  decidedAt: r['decided_at'] === null || r['decided_at'] === undefined ? null : iso(r['decided_at']),
  createdAt: iso(r['created_at']),
});

export class PgCrmStore implements CrmStore {
  constructor(private readonly db: Queryable) {}

  async upsertCompany(c: { name: string; nipHash: string | null; at: string }): Promise<Company> {
    const found = await this.db.query(c.nipHash !== null ? `SELECT * FROM crm_companies WHERE nip_hash = $1` : `SELECT * FROM crm_companies WHERE nip_hash IS NULL AND name = $1`, [c.nipHash ?? c.name]);
    if (found.rows[0]) return toCompany(found.rows[0]);
    const ins = await this.db.query(`INSERT INTO crm_companies (id, name, nip_hash, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (nip_hash) DO NOTHING RETURNING *`, [randomUUID(), c.name, c.nipHash, c.at]);
    if (ins.rows[0]) return toCompany(ins.rows[0]);
    const again = await this.db.query(`SELECT * FROM crm_companies WHERE nip_hash = $1`, [c.nipHash]);
    return toCompany(again.rows[0] as Record<string, unknown>);
  }
  async upsertContact(c: { companyId: string; subjectId: string; piiRef: string; at: string }): Promise<Contact> {
    const ins = await this.db.query(`INSERT INTO crm_contacts (id, company_id, subject_id, pii_ref, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (company_id, subject_id) DO NOTHING RETURNING *`, [randomUUID(), c.companyId, c.subjectId, c.piiRef, c.at]);
    if (ins.rows[0]) return toContact(ins.rows[0]);
    const r = await this.db.query(`SELECT * FROM crm_contacts WHERE company_id = $1 AND subject_id = $2`, [c.companyId, c.subjectId]);
    return toContact(r.rows[0] as Record<string, unknown>);
  }
  async getCompany(id: string): Promise<Company | null> {
    const r = await this.db.query(`SELECT * FROM crm_companies WHERE id = $1`, [id]);
    return r.rows[0] ? toCompany(r.rows[0]) : null;
  }
  async getContact(id: string): Promise<Contact | null> {
    const r = await this.db.query(`SELECT * FROM crm_contacts WHERE id = $1`, [id]);
    return r.rows[0] ? toContact(r.rows[0]) : null;
  }
  async appendConsent(e: ConsentEntry): Promise<void> {
    await this.db.query(`INSERT INTO crm_consents (contact_id, purpose, granted, at) VALUES ($1, $2, $3, $4)`, [e.contactId, e.purpose, e.granted, e.at]);
  }
  async consentState(contactId: string, purpose: ConsentPurpose): Promise<boolean> {
    const r = await this.db.query(`SELECT granted FROM crm_consents WHERE contact_id = $1 AND purpose = $2 ORDER BY at DESC, seq DESC LIMIT 1`, [contactId, purpose]);
    return r.rows[0]?.['granted'] === true;
  }
  async contactsWithConsent(purpose: ConsentPurpose): Promise<ContactRef[]> {
    const r = await this.db.query(
      `SELECT c.id, c.company_id FROM crm_contacts c
       WHERE (SELECT k.granted FROM crm_consents k WHERE k.contact_id = c.id AND k.purpose = $1 ORDER BY k.at DESC, k.seq DESC LIMIT 1) IS TRUE
       ORDER BY c.created_at, c.id`,
      [purpose],
    );
    return r.rows.map((x) => ({ contactId: String(x['id']), companyId: String(x['company_id']) }));
  }
  async createDeal(d: { companyId: string; contactId: string; idempotencyKey: string; at: string }): Promise<{ deal: Deal; created: boolean }> {
    const ins = await this.db.query(`INSERT INTO crm_deals (id, company_id, contact_id, idempotency_key, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`, [randomUUID(), d.companyId, d.contactId, d.idempotencyKey, d.at]);
    if (ins.rows[0]) return { deal: toDeal(ins.rows[0]), created: true };
    const r = await this.db.query(`SELECT * FROM crm_deals WHERE idempotency_key = $1`, [d.idempotencyKey]);
    return { deal: toDeal(r.rows[0] as Record<string, unknown>), created: false };
  }
  async getDeal(id: string): Promise<Deal | null> {
    const r = await this.db.query(`SELECT * FROM crm_deals WHERE id = $1`, [id]);
    return r.rows[0] ? toDeal(r.rows[0]) : null;
  }
  async setStage(dealId: string, stage: DealStage): Promise<void> {
    await this.db.query(`UPDATE crm_deals SET stage = $2 WHERE id = $1`, [dealId, stage]);
  }
  async createOffer(o: { dealId: string; body: string; at: string }): Promise<{ offer: OfferDraft; created: boolean }> {
    const ins = await this.db.query(`INSERT INTO crm_offer_drafts (id, deal_id, body, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *`, [randomUUID(), o.dealId, o.body, o.at]);
    if (ins.rows[0]) return { offer: toOffer(ins.rows[0]), created: true };
    const r = await this.db.query(`SELECT * FROM crm_offer_drafts WHERE deal_id = $1 AND status IN ('draft', 'awaiting_approval', 'approved') ORDER BY created_at DESC LIMIT 1`, [o.dealId]);
    return { offer: toOffer(r.rows[0] as Record<string, unknown>), created: false };
  }
  async getOffer(id: string): Promise<OfferDraft | null> {
    const r = await this.db.query(`SELECT * FROM crm_offer_drafts WHERE id = $1`, [id]);
    return r.rows[0] ? toOffer(r.rows[0]) : null;
  }
  async transitionOffer(id: string, from: OfferStatus, to: OfferStatus, decision?: { by: string; at: string }): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE crm_offer_drafts SET status = $3, decided_by = COALESCE($4::uuid, decided_by), decided_at = COALESCE($5::timestamptz, decided_at) WHERE id = $1 AND status = $2 RETURNING id`,
      [id, from, to, decision?.by ?? null, decision?.at ?? null],
    );
    return r.rows.length > 0;
  }
  async eraseSubject(subjectId: string): Promise<number> {
    await this.db.query(`DELETE FROM crm_deals WHERE contact_id IN (SELECT id FROM crm_contacts WHERE subject_id = $1)`, [subjectId]);
    const r = await this.db.query(`DELETE FROM crm_contacts WHERE subject_id = $1 RETURNING id`, [subjectId]);
    return r.rows.length;
  }
}
