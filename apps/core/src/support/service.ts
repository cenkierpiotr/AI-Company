import { createHash, randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { computeDueAt, slaMinutesFor, type QueuePriority, type SlaMap } from '../queues/sla.js';
import type { NightModeSettings } from '../settings/night-mode.js';
import type { SupportStore } from './store.js';
import {
  EXCEPTION_INTENT_TYPE,
  EXCEPTION_KINDS,
  REPLY_INTENT_TYPE,
  SUPPORT_CHANNELS,
  SupportError,
  type Actor,
  type ComplaintLink,
  type ExceptionKind,
  type ReplyDraft,
  type SupportChannel,
  type SupportException,
  type TextSealer,
  type Ticket,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
} from './types.js';

/** Agent (system) odpowiedzialny za obsluge klienta; w audycie i pozycjach inboxu. */
export const SUPPORT_AGENT_ID = '00000000-0000-4000-8000-000000000d02';
export const ESCALATION_INBOX_TYPE = 'support_escalation';
export const SLA_BREACH_REASON = 'SLA_BREACH';

const EXTERNAL_ID = /^[A-Za-z0-9:_.@-]{1,200}$/;
const ORDER_REF = /^[A-Za-z0-9:_./-]{1,100}$/;
const REASON = /^[A-Z0-9_]{1,64}$/;
const MAX_BODY = 20_000;

/** Tylko dla testow i dev: produkcyjny sealer szyfruje tresc kluczem osoby (pii_vault). */
export const utf8Sealer: TextSealer = { seal: (s) => Buffer.from(s, 'utf8'), open: (b) => b.toString('utf8') };

export interface SupportServiceDeps {
  store: SupportStore;
  clock: Clock;
  audit: AuditSink;
  inbox: InboxSink;
  /** Rejestr kanalow (`ChannelRegistry`): zgloszenie z nieznanego kanalu jest odrzucane. */
  channels: { has(code: string): boolean };
  night: () => NightModeSettings;
  /** SLA w minutach per priorytet (domyslne z queues/sla). */
  sla?: SlaMap;
  sealer?: TextSealer;
  /** Powiazanie reklamacji z magazynem i korekta (tylko szkice); brak = reklamacja bez powiazan. */
  link?: ComplaintLink;
}

export interface OpenTicketInput {
  channel: SupportChannel;
  from: string;
  subject: string;
  body: string;
  orderRef?: string;
  /** Identyfikator zdarzenia ze zrodla (np. Message-ID); klucz idempotencji. */
  externalId: string;
}

const COMPLAINT = /reklamac|uszkodz|zepsut|wadliw|brak(uje)? czesci|niezgodn/i;
const RETURN = /zwrot|odstep|odesla|zwroc/i;
const QUESTION = /pytani|czy moge|jak |kiedy |gdzie |\?/i;
const URGENT = /pilne|natychmiast|jak najszybciej|awaria|wstrzym/i;

/** Deterministyczna klasyfikacja po slowach kluczowych (bez LLM: wynik jest powtarzalny i audytowalny). */
export function classifyText(text: string): { category: TicketCategory; priority: TicketPriority } {
  const category: TicketCategory = COMPLAINT.test(text) ? 'complaint' : RETURN.test(text) ? 'return' : QUESTION.test(text) ? 'question' : 'other';
  const priority: TicketPriority = URGENT.test(text) ? 'urgent' : category === 'complaint' ? 'high' : category === 'other' ? 'low' : 'normal';
  return { category, priority };
}

const sha256 = (s: string): string => createHash('sha256').update(s.trim().toLowerCase()).digest('hex');
const isoOf = (d: Date): string => d.toISOString();

/**
 * Obsluga klienta: zgloszenia idempotentne po externalId, klasyfikacja, eskalacja po SLA, wyjatki od standardu.
 * Zadna metoda nie wysyla wiadomosci ani nie wykonuje korekty/zwrotu: wyjatek i odpowiedz to szkice z decyzja czlowieka.
 */
export class SupportService {
  private readonly sealer: TextSealer;
  constructor(private readonly d: SupportServiceDeps) {
    this.sealer = d.sealer ?? utf8Sealer;
  }

  private dueAt(createdAt: Date, priority: TicketPriority): string {
    return isoOf(computeDueAt(createdAt, slaMinutesFor(this.d.sla ?? {}, priority as QueuePriority), this.d.night()));
  }

  async openTicket(actor: Actor, input: OpenTicketInput): Promise<{ ticket: Ticket; created: boolean }> {
    if (!(SUPPORT_CHANNELS as readonly string[]).includes(input.channel)) throw new SupportError('INVALID', 'Nieobslugiwany kanal zgloszenia.');
    if (!this.d.channels.has(input.channel)) throw new SupportError('UNKNOWN_CHANNEL', 'Kanal nie jest zarejestrowany.');
    if (!EXTERNAL_ID.test(input.externalId)) throw new SupportError('INVALID', 'Niepoprawny externalId.');
    if (input.orderRef !== undefined && !ORDER_REF.test(input.orderRef)) throw new SupportError('INVALID', 'Niepoprawny orderRef.');
    if (input.from.trim().length === 0 || input.body.trim().length === 0 || input.body.length > MAX_BODY || input.subject.length > 500) throw new SupportError('INVALID', 'Niepoprawna tresc zgloszenia.');
    const now = this.d.clock.now();
    const res = await this.d.store.insertIfAbsent({
      externalId: input.externalId,
      channel: input.channel,
      fromHash: sha256(input.from),
      subject: this.sealer.seal(input.subject),
      body: this.sealer.seal(input.body),
      orderRef: input.orderRef ?? null,
      priority: 'normal',
      slaDueAt: this.dueAt(now, 'normal'),
      createdAt: isoOf(now),
    });
    if (res.created) {
      await this.d.audit.append({ actor, action: 'support.ticket.opened', meta: { subject_id: res.ticket.id, channel: res.ticket.channel } });
    }
    return res;
  }

  private async require(id: string): Promise<Ticket> {
    const t = await this.d.store.get(id);
    if (!t) throw new SupportError('NOT_FOUND', 'Nie ma takiego zgloszenia.');
    return t;
  }

  /** Klasyfikacja tresci zgloszenia; reklamacja z orderRef tworzy powiazanie z logistyka i SZKIC korekty (raz). */
  async classify(actor: Actor, ticketId: string): Promise<Ticket> {
    const t = await this.require(ticketId);
    if (t.status === 'resolved') throw new SupportError('ALREADY_RESOLVED', 'Zgloszenie jest zamkniete.');
    const sealed = await this.d.store.sealedContent(ticketId);
    const text = sealed ? `${this.sealer.open(sealed.subject)}\n${this.sealer.open(sealed.body)}` : '';
    const { category, priority } = classifyText(text);
    const now = this.d.clock.now();
    let complaintRef = t.complaintRef;
    let correctionDraftRef = t.correctionDraftRef;
    if (category === 'complaint' && t.orderRef !== null && this.d.link && complaintRef === null) {
      complaintRef = await this.d.link.registerComplaint(t.orderRef, t.id);
      correctionDraftRef = await this.d.link.draftCorrection(t.orderRef, t.id);
    }
    const created = new Date(t.createdAt);
    const upd = await this.d.store.update(ticketId, { category, priority, slaDueAt: this.dueAt(created, priority), complaintRef, correctionDraftRef, updatedAt: isoOf(now) });
    if (!upd) throw new SupportError('NOT_FOUND', 'Nie ma takiego zgloszenia.');
    await this.d.audit.append({ actor, action: 'support.ticket.classified', meta: { subject_id: t.id, category, severity: priority } });
    return upd;
  }

  /** Eskalacja do czlowieka; idempotentna (druga eskalacja nie dubluje pozycji w inboxie). */
  async escalate(actor: Actor, ticketId: string, reason: string): Promise<Ticket> {
    if (!REASON.test(reason)) throw new SupportError('INVALID', 'Powod eskalacji: kod A-Z0-9_.');
    const t = await this.require(ticketId);
    if (t.status === 'resolved') throw new SupportError('ALREADY_RESOLVED', 'Zgloszenie jest zamkniete.');
    if (t.status === 'escalated') return t;
    const upd = await this.d.store.update(ticketId, { status: 'escalated', escalatedReason: reason, updatedAt: isoOf(this.d.clock.now()) });
    if (!upd) throw new SupportError('NOT_FOUND', 'Nie ma takiego zgloszenia.');
    await this.d.audit.append({ actor, action: 'support.ticket.escalated', meta: { subject_id: t.id, reason_code: reason } });
    await this.d.inbox.enqueue({
      intentId: randomUUID(),
      agentId: SUPPORT_AGENT_ID,
      type: ESCALATION_INBOX_TYPE,
      requiresContentPreview: false,
      payload: { ticket_id: t.id, reason, priority: upd.priority, category: upd.category },
      taint: 'internal',
    });
    return upd;
  }

  /** Eskaluje zgloszenia `open` po terminie SLA (czas roboczy). Zwraca liczbe eskalacji. */
  async escalateOverdue(limit = 100): Promise<number> {
    const due = await this.d.store.overdue(isoOf(this.d.clock.now()), limit);
    for (const t of due) await this.escalate({ kind: 'system', id: SUPPORT_AGENT_ID }, t.id, SLA_BREACH_REASON);
    return due.length;
  }

  /** Zamkniecie zgloszenia: tylko czlowiek. */
  async resolve(actor: Actor, ticketId: string): Promise<Ticket> {
    if (actor.kind !== 'human') throw new SupportError('FORBIDDEN', 'Zamkniecie zgloszenia nalezy do czlowieka.');
    const t = await this.require(ticketId);
    if (t.status === 'resolved') return t;
    const at = isoOf(this.d.clock.now());
    const upd = await this.d.store.update(ticketId, { status: 'resolved', resolvedBy: actor.id, resolvedAt: at, updatedAt: at });
    if (!upd) throw new SupportError('NOT_FOUND', 'Nie ma takiego zgloszenia.');
    await this.d.audit.append({ actor, action: 'support.ticket.resolved', meta: { subject_id: t.id } });
    return upd;
  }

  /** Wyjatek od standardu: tylko propozycja + pozycja w inboxie (approval intent.support.exception); nic sie nie wykonuje. */
  async proposeException(actor: Actor, ticketId: string, kind: ExceptionKind): Promise<SupportException> {
    if (!(EXCEPTION_KINDS as readonly string[]).includes(kind)) throw new SupportError('INVALID', 'Nieznany rodzaj wyjatku.');
    const t = await this.require(ticketId);
    if (t.status === 'resolved') throw new SupportError('ALREADY_RESOLVED', 'Zgloszenie jest zamkniete.');
    const existing = await this.d.store.pendingException(ticketId, kind);
    if (existing) return existing;
    const rec = await this.d.store.insertException({ ticketId, kind, proposedBy: actor.id, createdAt: isoOf(this.d.clock.now()) });
    await this.d.audit.append({ actor, action: 'support.exception.proposed', meta: { subject_id: rec.id, ticket_id: t.id, kind } });
    await this.d.inbox.enqueue({
      intentId: randomUUID(),
      agentId: SUPPORT_AGENT_ID,
      type: EXCEPTION_INTENT_TYPE,
      requiresContentPreview: true,
      payload: { exception_id: rec.id, ticket_id: t.id, kind },
      taint: 'internal',
    });
    return rec;
  }

  /** Decyzja o wyjatku: wylacznie czlowiek (agent dostaje FORBIDDEN); rozstrzygniete nie wraca do pending. */
  async decideException(actor: Actor, exceptionId: string, decision: 'approved' | 'rejected'): Promise<SupportException> {
    if (actor.kind !== 'human') throw new SupportError('FORBIDDEN', 'Wyjatek zatwierdza tylko czlowiek.');
    const cur = await this.d.store.getException(exceptionId);
    if (!cur) throw new SupportError('NOT_FOUND', 'Nie ma takiego wyjatku.');
    const done = await this.d.store.decideException(exceptionId, decision, actor.id, isoOf(this.d.clock.now()));
    if (!done) throw new SupportError('ALREADY_DECIDED', 'Wyjatek jest juz rozstrzygniety.');
    await this.d.audit.append({ actor, action: decision === 'approved' ? 'support.exception.approved' : 'support.exception.rejected', meta: { subject_id: done.id, ticket_id: done.ticketId, kind: done.kind } });
    return done;
  }

  /** Szkic odpowiedzi do klienta: trafia do inboxu do zatwierdzenia, nigdy nie jest wysylany przez serwis. */
  async draftReply(actor: Actor, ticketId: string, content: string): Promise<ReplyDraft> {
    if (content.trim().length === 0 || content.length > MAX_BODY) throw new SupportError('INVALID', 'Niepoprawna tresc szkicu.');
    const t = await this.require(ticketId);
    const rec = await this.d.store.insertReplyDraft({ ticketId, content: this.sealer.seal(content), createdAt: isoOf(this.d.clock.now()) });
    await this.d.audit.append({ actor, action: 'support.reply.drafted', meta: { subject_id: rec.id, ticket_id: t.id } });
    await this.d.inbox.enqueue({
      intentId: randomUUID(),
      agentId: SUPPORT_AGENT_ID,
      type: REPLY_INTENT_TYPE,
      requiresContentPreview: true,
      payload: { reply_draft_id: rec.id, ticket_id: t.id, reason: 'Szkic odpowiedzi do klienta czeka na zatwierdzenie' },
      taint: 'internal',
    });
    return rec;
  }

  /** Zatwierdzenie szkicu odpowiedzi: tylko czlowiek; faktyczna wysylka idzie przez bramke kanalu (email-out/sms), poza tym serwisem. */
  async decideReply(actor: Actor, draftId: string, decision: 'approved' | 'rejected'): Promise<ReplyDraft> {
    if (actor.kind !== 'human') throw new SupportError('FORBIDDEN', 'Odpowiedz zatwierdza tylko czlowiek.');
    const done = await this.d.store.decideReplyDraft(draftId, decision);
    if (!done) throw new SupportError('ALREADY_DECIDED', 'Szkic nie istnieje lub jest juz rozstrzygniety.');
    await this.d.audit.append({ actor, action: decision === 'approved' ? 'support.reply.approved' : 'support.reply.rejected', meta: { subject_id: done.id, ticket_id: done.ticketId } });
    return done;
  }

  list(status: TicketStatus | undefined, limit: number): Promise<Ticket[]> {
    return this.d.store.list(status, limit);
  }

  get(id: string): Promise<Ticket | null> {
    return this.d.store.get(id);
  }
}
