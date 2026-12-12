import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { CrmService } from '../crm/service.js';
import type { ContactRef } from '../crm/types.js';
import type { MarketingStore } from './store.js';
import { RESPONSE_KINDS, type Campaign, type CampaignMetrics, type ComplianceIssue, type ComplianceResult, type MarketingActor, type ResponseKind } from './types.js';

/** Typ intencji zatwierdzenia wysylki kampanii (nie temat NATS). */
export const CAMPAIGN_SEND_INTENT = ['intent', 'campaign', 'send'].join('.');
export const CAMPAIGN_AGENT_ID = 'campaign-drafter';

export type MarketingErrorCode = 'NOT_FOUND' | 'FORBIDDEN_ACTOR' | 'BAD_STATE' | 'NOT_COMPLIANT' | 'NO_AUDIENCE' | 'NOT_APPROVED' | 'BAD_INPUT';
export class MarketingError extends Error {
  constructor(
    readonly code: MarketingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MarketingError';
  }
}

/** Zrodlo odbiorcow to wylacznie CRM (zgody); marketing nie trzyma wlasnej listy zgod. */
export type ConsentSource = Pick<CrmService, 'listContactsWithConsent' | 'recordConsent'>;

/**
 * Port bramki wysylki kampanii. Tylko tryb DRAFT: tworzy szkic partii do wysylki przez bramke email-out
 * (ktora sama wymaga flag zgodnosci). Marketing nie ma metody wysylki bezposredniej.
 */
export interface CampaignSendPort {
  draftBatch(b: { campaignId: string; recipients: ContactRef[]; subject: string; body: string }): Promise<{ batchId: string }>;
}

export class FakeCampaignSendPort implements CampaignSendPort {
  readonly batches: { campaignId: string; recipients: ContactRef[]; subject: string; body: string }[] = [];
  async draftBatch(b: { campaignId: string; recipients: ContactRef[]; subject: string; body: string }): Promise<{ batchId: string }> {
    this.batches.push(b);
    return { batchId: `batch-${this.batches.length}` };
  }
}

const UNSUBSCRIBE = /wypis|zrezygn/i;
const CLAIMS = /gwarantuj|100\s?%|bez ryzyka|najlepsz\w+ na rynku|najtańsz|pewny zysk|natychmiastow\w+ efekt|zero ryzyka/i;
const PRICE = /\d+([.,]\d+)?\s*(zł|pln|eur|usd|€|\$)|rabat\s*\d+|\d+\s*%\s*(taniej|rabat)/i;

/** Kontrola zgodnosci tresci: wypis, brak obietnic bez pokrycia, brak cen. Czysta funkcja (bez LLM). */
export function checkContent(subject: string, body: string): ComplianceResult {
  const issues: ComplianceIssue[] = [];
  if (subject.trim() === '' || body.trim() === '') issues.push({ code: 'EMPTY', message: 'Temat i treść nie mogą być puste.' });
  const text = `${subject}\n${body}`;
  if (!UNSUBSCRIBE.test(body)) issues.push({ code: 'NO_UNSUBSCRIBE', message: 'Brak informacji o możliwości wypisu.' });
  if (CLAIMS.test(text)) issues.push({ code: 'UNSUPPORTED_CLAIM', message: 'Obietnica bez pokrycia (gwarancje, wartości absolutne).' });
  if (PRICE.test(text)) issues.push({ code: 'PRICE_IN_TEXT', message: 'Treść nie może zawierać cen, walut ani rabatów.' });
  return { ok: issues.length === 0, issues };
}

export interface MarketingServiceDeps {
  store: MarketingStore;
  crm: ConsentSource;
  clock: Clock;
  inbox: InboxSink;
  send: CampaignSendPort;
  audit?: AuditSink;
}

export class MarketingService {
  constructor(private readonly d: MarketingServiceDeps) {}

  private now(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: MarketingActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit?.append({ actor: { kind: actor.kind, id: actor.id }, action, meta });
  }
  private async need(id: string): Promise<Campaign> {
    const c = await this.d.store.getCampaign(id);
    if (!c) throw new MarketingError('NOT_FOUND', 'Brak kampanii.');
    return c;
  }

  async createCampaign(i: { name: string; subject: string; body: string }): Promise<Campaign> {
    const name = i.name.trim();
    if (name.length < 1 || name.length > 200 || i.subject.length > 300 || i.body.length > 20000) throw new MarketingError('BAD_INPUT', 'Nieprawidłowe dane kampanii.');
    return this.d.store.createCampaign({ name, subject: i.subject, body: i.body, at: this.now() });
  }

  async editContent(campaignId: string, c: { subject: string; body: string }): Promise<void> {
    const camp = await this.need(campaignId);
    if (camp.status !== 'draft') throw new MarketingError('BAD_STATE', 'Treść można zmieniać tylko w szkicu.');
    await this.d.store.updateContent(campaignId, c);
  }

  /** Odbiorcy = kontakty z aktualna zgoda marketingowa w CRM, bez wypisanych. Migawka zapisywana przy kampanii. */
  async selectAudience(campaignId: string): Promise<ContactRef[]> {
    const camp = await this.need(campaignId);
    if (camp.status !== 'draft' && camp.status !== 'awaiting_approval') throw new MarketingError('BAD_STATE', 'Odbiorców wybiera się przed zatwierdzeniem.');
    const refs = await this.currentAudience();
    await this.d.store.replaceAudience(campaignId, refs.map((r) => r.contactId));
    return refs;
  }

  private async currentAudience(): Promise<ContactRef[]> {
    const [consented, unsubs] = await Promise.all([this.d.crm.listContactsWithConsent('marketing'), this.d.store.unsubscribed()]);
    return consented.filter((c) => !unsubs.has(c.contactId));
  }

  async checkCompliance(campaignId: string): Promise<ComplianceResult> {
    const camp = await this.need(campaignId);
    const res = checkContent(camp.subject, camp.body);
    await this.d.store.setCompliance(campaignId, res.ok ? 'passed' : 'failed');
    return res;
  }

  /**
   * Planowanie wysylki = tylko zgloszenie do zatwierdzenia czlowieka (intent.campaign.send). Wymaga kontroli zgodnosci
   * zakonczonej wynikiem passed i niepustej grupy odbiorcow. Nic nie wychodzi na zewnatrz.
   */
  async scheduleSend(campaignId: string, sendAt: string): Promise<Campaign> {
    const camp = await this.need(campaignId);
    if (Number.isNaN(Date.parse(sendAt))) throw new MarketingError('BAD_INPUT', 'Nieprawidłowy termin wysyłki.');
    if (camp.complianceStatus !== 'passed') throw new MarketingError('NOT_COMPLIANT', 'Kampania nie przeszła kontroli zgodności.');
    const aud = await this.d.store.audience(campaignId);
    if (aud.length === 0) throw new MarketingError('NO_AUDIENCE', 'Brak odbiorców z aktualną zgodą.');
    if (!(await this.d.store.transition(campaignId, 'draft', 'awaiting_approval', { sendAt }))) throw new MarketingError('BAD_STATE', 'Kampania nie jest szkicem.');
    await this.d.inbox.enqueue({
      intentId: campaignId,
      agentId: CAMPAIGN_AGENT_ID,
      type: CAMPAIGN_SEND_INTENT,
      requiresContentPreview: true,
      payload: { campaignId, subject: camp.subject, body: camp.body, recipients: aud.length, sendAt },
      taint: 'internal',
    });
    return this.need(campaignId);
  }

  /** Decyzja czlowieka. Agent nie zatwierdza. */
  async decideSend(campaignId: string, actor: MarketingActor, approve: boolean): Promise<Campaign> {
    if (actor.kind !== 'human') throw new MarketingError('FORBIDDEN_ACTOR', 'Wysyłkę kampanii zatwierdza wyłącznie człowiek.');
    await this.need(campaignId);
    if (!(await this.d.store.transition(campaignId, 'awaiting_approval', approve ? 'approved' : 'rejected', { by: actor.id, at: this.now() }))) {
      throw new MarketingError('BAD_STATE', 'Kampania nie oczekuje na decyzję.');
    }
    await this.audit(actor, approve ? 'marketing.campaign.approved' : 'marketing.campaign.rejected', { campaign_id: campaignId });
    return this.need(campaignId);
  }

  /**
   * Przekazanie zatwierdzonej kampanii do bramki jako szkic partii. Bez zatwierdzenia: NOT_APPROVED.
   * Odbiorcy sa przeliczani w chwili wysylki (wypis lub cofnieta zgoda po zatwierdzeniu wylacza kontakt). Idempotentne.
   */
  async dispatch(campaignId: string): Promise<{ batchId: string; recipients: number }> {
    const camp = await this.need(campaignId);
    if (camp.status !== 'approved') {
      throw new MarketingError(camp.status === 'dispatched' ? 'BAD_STATE' : 'NOT_APPROVED', camp.status === 'dispatched' ? 'Kampania już przekazana do bramki.' : 'Wysyłka bez zatwierdzenia człowieka jest zablokowana.');
    }
    const snapshot = new Set(await this.d.store.audience(campaignId));
    const live = (await this.currentAudience()).filter((r) => snapshot.has(r.contactId));
    if (live.length === 0) throw new MarketingError('NO_AUDIENCE', 'Brak odbiorców z aktualną zgodą.');
    if (!(await this.d.store.transition(campaignId, 'approved', 'dispatched'))) throw new MarketingError('BAD_STATE', 'Kampania już przekazana do bramki.');
    const { batchId } = await this.d.send.draftBatch({ campaignId, recipients: live, subject: camp.subject, body: camp.body });
    await this.d.store.recordDispatch(campaignId, batchId, live.length, this.now());
    await this.d.store.replaceAudience(campaignId, live.map((r) => r.contactId));
    return { batchId, recipients: live.length };
  }

  /** Wypis: lista supresji marketingu oraz natychmiastowe cofniecie zgody marketingowej w CRM. */
  async recordUnsubscribe(contactId: string, at?: string): Promise<void> {
    await this.d.store.addUnsubscribe(contactId, at ?? this.now());
    await this.d.crm.recordConsent(contactId, 'marketing', false, at);
  }

  /** Odpowiedz na kampanie; tylko od odbiorcow tej kampanii. Rodzaj unsubscribe uruchamia wypis. Idempotentne. */
  async recordResponse(campaignId: string, contactId: string, kind: ResponseKind): Promise<boolean> {
    if (!RESPONSE_KINDS.includes(kind)) throw new MarketingError('BAD_INPUT', 'Nieznany rodzaj odpowiedzi.');
    await this.need(campaignId);
    if (!(await this.d.store.audience(campaignId)).includes(contactId)) throw new MarketingError('BAD_INPUT', 'Kontakt nie jest odbiorcą kampanii.');
    const fresh = await this.d.store.addResponse(campaignId, contactId, kind, this.now());
    if (fresh && kind === 'unsubscribe') await this.recordUnsubscribe(contactId);
    return fresh;
  }

  async metrics(campaignId: string): Promise<CampaignMetrics> {
    await this.need(campaignId);
    const [aud, sent, counts] = await Promise.all([this.d.store.audience(campaignId), this.d.store.dispatchRecipients(campaignId), this.d.store.responseCounts(campaignId)]);
    const base = sent ?? aud.length;
    return { audience: aud.length, dispatched: sent ?? 0, ...counts, replyRateBp: base === 0 ? 0 : Math.floor((counts.reply * 10_000) / base) };
  }

  /** RODO: usuniecie kontaktu z odbiorcow, odpowiedzi i supresji (po usunieciu w CRM). */
  async eraseContact(contactId: string): Promise<void> {
    await this.d.store.eraseContact(contactId);
    await this.audit({ kind: 'human', id: 'system' }, 'marketing.contact.erased', { contact_id: contactId });
  }
}
