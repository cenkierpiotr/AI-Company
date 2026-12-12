import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { Campaign, CampaignStatus, ComplianceStatus, ResponseKind } from './types.js';

export interface MarketingStore {
  createCampaign(c: { name: string; subject: string; body: string; at: string }): Promise<Campaign>;
  getCampaign(id: string): Promise<Campaign | null>;
  updateContent(id: string, c: { subject: string; body: string }): Promise<void>;
  setCompliance(id: string, s: ComplianceStatus): Promise<void>;
  /** Przejscie statusu tylko z oczekiwanego (ochrona przed podwojna decyzja/wysylka). */
  transition(id: string, from: CampaignStatus, to: CampaignStatus, p?: { sendAt?: string; by?: string; at?: string }): Promise<boolean>;
  replaceAudience(campaignId: string, contactIds: string[]): Promise<void>;
  audience(campaignId: string): Promise<string[]>;
  addUnsubscribe(contactId: string, at: string): Promise<void>;
  unsubscribed(): Promise<Set<string>>;
  /** Idempotentnie po (kampania, kontakt, rodzaj): zwraca true tylko dla nowej odpowiedzi. */
  addResponse(campaignId: string, contactId: string, kind: ResponseKind, at: string): Promise<boolean>;
  responseCounts(campaignId: string): Promise<Record<ResponseKind, number>>;
  /** Jedna partia na kampanie; false gdy juz zapisana. */
  recordDispatch(campaignId: string, batchId: string, recipients: number, at: string): Promise<boolean>;
  dispatchRecipients(campaignId: string): Promise<number | null>;
  /** RODO: usuwa kontakt z odbiorcow, odpowiedzi i supresji. */
  eraseContact(contactId: string): Promise<void>;
}

const zero = (): Record<ResponseKind, number> => ({ open: 0, click: 0, reply: 0, unsubscribe: 0 });

export class InMemoryMarketingStore implements MarketingStore {
  readonly campaigns = new Map<string, Campaign>();
  readonly audiences = new Map<string, Set<string>>();
  readonly unsubs = new Map<string, string>();
  readonly responses: { campaignId: string; contactId: string; kind: ResponseKind; at: string }[] = [];
  readonly dispatches = new Map<string, { batchId: string; recipients: number }>();

  async createCampaign(c: { name: string; subject: string; body: string; at: string }): Promise<Campaign> {
    const camp: Campaign = { id: randomUUID(), name: c.name, subject: c.subject, body: c.body, status: 'draft', complianceStatus: 'unchecked', sendAt: null, decidedBy: null, decidedAt: null, createdAt: c.at };
    this.campaigns.set(camp.id, camp);
    return camp;
  }
  async getCampaign(id: string): Promise<Campaign | null> {
    return this.campaigns.get(id) ?? null;
  }
  async updateContent(id: string, c: { subject: string; body: string }): Promise<void> {
    const x = this.campaigns.get(id);
    if (x) this.campaigns.set(id, { ...x, ...c, complianceStatus: 'unchecked' });
  }
  async setCompliance(id: string, s: ComplianceStatus): Promise<void> {
    const x = this.campaigns.get(id);
    if (x) this.campaigns.set(id, { ...x, complianceStatus: s });
  }
  async transition(id: string, from: CampaignStatus, to: CampaignStatus, p?: { sendAt?: string; by?: string; at?: string }): Promise<boolean> {
    const x = this.campaigns.get(id);
    if (!x || x.status !== from) return false;
    this.campaigns.set(id, { ...x, status: to, ...(p?.sendAt ? { sendAt: p.sendAt } : {}), ...(p?.by && p.at ? { decidedBy: p.by, decidedAt: p.at } : {}) });
    return true;
  }
  async replaceAudience(campaignId: string, contactIds: string[]): Promise<void> {
    this.audiences.set(campaignId, new Set(contactIds));
  }
  async audience(campaignId: string): Promise<string[]> {
    return [...(this.audiences.get(campaignId) ?? [])];
  }
  async addUnsubscribe(contactId: string, at: string): Promise<void> {
    if (!this.unsubs.has(contactId)) this.unsubs.set(contactId, at);
  }
  async unsubscribed(): Promise<Set<string>> {
    return new Set(this.unsubs.keys());
  }
  async addResponse(campaignId: string, contactId: string, kind: ResponseKind, at: string): Promise<boolean> {
    if (this.responses.some((r) => r.campaignId === campaignId && r.contactId === contactId && r.kind === kind)) return false;
    this.responses.push({ campaignId, contactId, kind, at });
    return true;
  }
  async responseCounts(campaignId: string): Promise<Record<ResponseKind, number>> {
    const out = zero();
    for (const r of this.responses) if (r.campaignId === campaignId) out[r.kind]++;
    return out;
  }
  async recordDispatch(campaignId: string, batchId: string, recipients: number): Promise<boolean> {
    if (this.dispatches.has(campaignId)) return false;
    this.dispatches.set(campaignId, { batchId, recipients });
    return true;
  }
  async dispatchRecipients(campaignId: string): Promise<number | null> {
    return this.dispatches.get(campaignId)?.recipients ?? null;
  }
  async eraseContact(contactId: string): Promise<void> {
    for (const set of this.audiences.values()) set.delete(contactId);
    this.unsubs.delete(contactId);
    for (let i = this.responses.length - 1; i >= 0; i--) if (this.responses[i]!.contactId === contactId) this.responses.splice(i, 1);
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const nullable = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const toCampaign = (r: Record<string, unknown>): Campaign => ({
  id: String(r['id']),
  name: String(r['name']),
  subject: String(r['subject']),
  body: String(r['body']),
  status: String(r['status']) as CampaignStatus,
  complianceStatus: String(r['compliance_status']) as ComplianceStatus,
  sendAt: nullable(r['send_at']),
  decidedBy: r['decided_by'] === null || r['decided_by'] === undefined ? null : String(r['decided_by']),
  decidedAt: nullable(r['decided_at']),
  createdAt: iso(r['created_at']),
});

export class PgMarketingStore implements MarketingStore {
  constructor(private readonly db: Queryable) {}

  async createCampaign(c: { name: string; subject: string; body: string; at: string }): Promise<Campaign> {
    const r = await this.db.query(`INSERT INTO marketing_campaigns (id, name, subject, body, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *`, [randomUUID(), c.name, c.subject, c.body, c.at]);
    return toCampaign(r.rows[0] as Record<string, unknown>);
  }
  async getCampaign(id: string): Promise<Campaign | null> {
    const r = await this.db.query(`SELECT * FROM marketing_campaigns WHERE id = $1`, [id]);
    return r.rows[0] ? toCampaign(r.rows[0]) : null;
  }
  async updateContent(id: string, c: { subject: string; body: string }): Promise<void> {
    await this.db.query(`UPDATE marketing_campaigns SET subject = $2, body = $3, compliance_status = 'unchecked' WHERE id = $1 AND status = 'draft'`, [id, c.subject, c.body]);
  }
  async setCompliance(id: string, s: ComplianceStatus): Promise<void> {
    await this.db.query(`UPDATE marketing_campaigns SET compliance_status = $2 WHERE id = $1`, [id, s]);
  }
  async transition(id: string, from: CampaignStatus, to: CampaignStatus, p?: { sendAt?: string; by?: string; at?: string }): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE marketing_campaigns SET status = $3, send_at = COALESCE($4::timestamptz, send_at), decided_by = COALESCE($5::uuid, decided_by), decided_at = COALESCE($6::timestamptz, decided_at) WHERE id = $1 AND status = $2 RETURNING id`,
      [id, from, to, p?.sendAt ?? null, p?.by ?? null, p?.by ? (p.at ?? null) : null],
    );
    return r.rows.length > 0;
  }
  async replaceAudience(campaignId: string, contactIds: string[]): Promise<void> {
    await this.db.query(`DELETE FROM marketing_audience WHERE campaign_id = $1`, [campaignId]);
    if (contactIds.length > 0) {
      await this.db.query(`INSERT INTO marketing_audience (campaign_id, contact_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [campaignId, contactIds]);
    }
  }
  async audience(campaignId: string): Promise<string[]> {
    const r = await this.db.query(`SELECT contact_id FROM marketing_audience WHERE campaign_id = $1 ORDER BY contact_id`, [campaignId]);
    return r.rows.map((x) => String(x['contact_id']));
  }
  async addUnsubscribe(contactId: string, at: string): Promise<void> {
    await this.db.query(`INSERT INTO marketing_unsubscribes (contact_id, at) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [contactId, at]);
  }
  async unsubscribed(): Promise<Set<string>> {
    const r = await this.db.query(`SELECT contact_id FROM marketing_unsubscribes`);
    return new Set(r.rows.map((x) => String(x['contact_id'])));
  }
  async addResponse(campaignId: string, contactId: string, kind: ResponseKind, at: string): Promise<boolean> {
    const r = await this.db.query(`INSERT INTO marketing_responses (campaign_id, contact_id, kind, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`, [campaignId, contactId, kind, at]);
    return r.rows.length > 0;
  }
  async responseCounts(campaignId: string): Promise<Record<ResponseKind, number>> {
    const r = await this.db.query(`SELECT kind, count(*)::int AS n FROM marketing_responses WHERE campaign_id = $1 GROUP BY kind`, [campaignId]);
    const out = zero();
    for (const x of r.rows) out[String(x['kind']) as ResponseKind] = Number(x['n']);
    return out;
  }
  async recordDispatch(campaignId: string, batchId: string, recipients: number, at: string): Promise<boolean> {
    const r = await this.db.query(`INSERT INTO marketing_dispatches (campaign_id, batch_id, recipients, at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING campaign_id`, [campaignId, batchId, recipients, at]);
    return r.rows.length > 0;
  }
  async dispatchRecipients(campaignId: string): Promise<number | null> {
    const r = await this.db.query(`SELECT recipients FROM marketing_dispatches WHERE campaign_id = $1`, [campaignId]);
    return r.rows[0] ? Number(r.rows[0]['recipients']) : null;
  }
  async eraseContact(contactId: string): Promise<void> {
    // Kaskada z crm_contacts robi to w bazie; jawne usuniecie dla wolania spoza kaskady.
    await this.db.query(`DELETE FROM marketing_audience WHERE contact_id = $1`, [contactId]);
    await this.db.query(`DELETE FROM marketing_responses WHERE contact_id = $1`, [contactId]);
    await this.db.query(`DELETE FROM marketing_unsubscribes WHERE contact_id = $1`, [contactId]);
  }
}
