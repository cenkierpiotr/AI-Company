import { createHash } from 'node:crypto';
import {
  assertMode,
  type Connector,
  type ConnectorMode,
  type ModeGates,
} from '@acos/connector-sdk';
import type {
  ChatNotificationDraft,
  HelpdeskBackend,
  HelpdeskPort,
  ListTicketsOptions,
  Ticket,
  TicketComment,
  TicketCommentDraft,
  TicketDraft,
} from './types.js';

export * from './types.js';
export { API_VERSION, connectorManifest } from './manifest.js';
export { ZendeskBackend, ZENDESK_API_VERSION, type ZendeskOptions } from './zendesk.js';
export { FreshdeskBackend, FRESHDESK_API_VERSION, type FreshdeskOptions } from './freshdesk.js';
export { JiraBackend, JIRA_API_VERSION, type JiraOptions } from './jira.js';
export { TeamsBackend, type TeamsOptions } from './teams.js';
export type { AuthSource, HttpDeps } from './http.js';

const MAX = 5000;
const CHAT_MAX = 4000;
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
const MASS_MENTION = /<!(channel|here|everyone)>|(^|\s)@(channel|here|everyone)\b/i;
const PRIO = new Set(['low', 'normal', 'high', 'urgent']);
const STATUS = new Set(['new', 'open', 'pending', 'hold', 'solved', 'closed']);

/** Stabilny klucz idempotencji z tresci (hex SHA-256); powtorzenie = ten sam skutek. */
export function createKey(provider: string, method: string, body: string): string {
  return createHash('sha256').update(`${provider}|${method}|${body}`).digest('hex');
}

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

function checkTicket(d: TicketDraft): void {
  if (d.subject.trim().length < 1 || d.subject.length > 200) throw new ValidationError('subject: 1-200 znakow');
  if (d.body.trim().length < 1 || d.body.length > MAX) throw new ValidationError('body: 1-5000 znakow');
  if (d.requesterEmail !== undefined && !EMAIL.test(d.requesterEmail)) throw new ValidationError('niepoprawny adres zglaszajacego');
  if (d.priority !== undefined && !PRIO.has(d.priority)) throw new ValidationError('niepoprawna priorytet');
  if (d.status !== undefined && !STATUS.has(d.status)) throw new ValidationError('niepoprawny status');
}

function checkComment(d: TicketCommentDraft): void {
  if (!d.ticketId.trim()) throw new ValidationError('brak ticketId');
  if (d.body.trim().length < 1 || d.body.length > MAX) throw new ValidationError('comment: 1-5000 znakow');
}

function checkChat(d: ChatNotificationDraft): void {
  if (d.text.trim().length < 1 || d.text.length > CHAT_MAX) throw new ValidationError('tekst: 1-4000 znakow');
  if (MASS_MENTION.test(d.text)) throw new ValidationError('Wzmianki masowe sa zablokowane.');
}

export interface HelpdeskOptions {
  backend: HelpdeskBackend;
  mode?: ConnectorMode;
  gates?: ModeGates;
}

/**
 * Konektor `both`: odczyt (listTickets, getTicket) dziala w kazdym trybie; zapis (createTicket,
 * addComment, notify) tylko w trybie execute za bramka executeAllowed (assertMode, fail closed).
 * W trybie draft zapisy sa budowane i zapisywane jako szkic, NIC nie wychodzi (SaasOutAdapter).
 * Tresc przychodzaca jest nieufna (untrusted).
 */
export class HelpdeskConnector implements Connector, HelpdeskPort {
  readonly name: string;
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  /** Szkice zlozone w trybie draft (do podgladu i zatwierdzenia czlowieka). */
  readonly drafts: string[] = [];
  constructor(private readonly o: HelpdeskOptions) {
    this.name = o.backend.provider;
    this.mode = o.mode ?? 'draft';
    if (this.mode !== 'read') assertMode('out', this.mode, o.gates);
  }

  async listTickets(options: ListTicketsOptions = {}): Promise<Ticket[]> {
    return this.o.backend.list(options);
  }

  async getTicket(id: string): Promise<Ticket> {
    if (!id.trim()) throw new ValidationError('brak id');
    return this.o.backend.get(id);
  }

  async createTicket(draft: TicketDraft): Promise<Ticket | { status: 'drafted'; idempotencyKey: string }> {
    checkTicket(draft);
    const key = draft.idempotencyKey ?? createKey(this.o.backend.provider, 'createTicket', `${draft.subject}|${draft.body}`);
    if (this.mode === 'draft') {
      if (!this.drafts.includes(key)) this.drafts.push(key);
      return { status: 'drafted', idempotencyKey: key };
    }
    assertMode('out', this.mode, this.o.gates);
    return this.o.backend.create(draft, key);
  }

  async addComment(draft: TicketCommentDraft): Promise<TicketComment | { status: 'drafted'; idempotencyKey: string }> {
    checkComment(draft);
    const key = draft.idempotencyKey ?? createKey(this.o.backend.provider, 'addComment', `${draft.ticketId}|${draft.body}|${draft.isPrivate ?? false}`);
    if (this.mode === 'draft') {
      if (!this.drafts.includes(key)) this.drafts.push(key);
      return { status: 'drafted', idempotencyKey: key };
    }
    assertMode('out', this.mode, this.o.gates);
    return this.o.backend.comment(draft, key);
  }

  async notify(draft: ChatNotificationDraft): Promise<{ status: 'drafted' | 'sent'; idempotencyKey: string }> {
    checkChat(draft);
    const key = draft.idempotencyKey ?? createKey(this.o.backend.provider, 'notify', draft.text);
    if (this.mode === 'draft') {
      if (!this.drafts.includes(key)) this.drafts.push(key);
      return { status: 'drafted', idempotencyKey: key };
    }
    assertMode('out', this.mode, this.o.gates);
    await this.o.backend.notify(draft, key);
    return { status: 'sent', idempotencyKey: key };
  }
}

/** Atrapa w pamieci (bez sieci); zapisy idempotentne po kluczu. */
export class FakeHelpdeskConnector implements Connector, HelpdeskPort {
  readonly name = 'helpdesk-fake';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly tickets: Map<string, Ticket> = new Map();
  readonly comments: Map<string, TicketComment> = new Map();
  readonly notified: string[] = [];
  private readonly byKey = new Map<string, string>();
  private seq = 0;

  async listTickets(options: ListTicketsOptions = {}): Promise<Ticket[]> {
    let out = [...this.tickets.values()];
    if (options.requesterEmail) out = out.filter((t) => t.requesterEmail === options.requesterEmail);
    if (options.updatedSince) {
      const since = new Date(options.updatedSince).getTime();
      out = out.filter((t) => (t.updatedAt ? new Date(t.updatedAt).getTime() : 0) >= since);
    }
    return out;
  }

  async getTicket(id: string): Promise<Ticket> {
    const t = this.tickets.get(id);
    if (!t) throw new Error('nieznany bilet');
    return t;
  }

  async createTicket(draft: TicketDraft): Promise<Ticket> {
    const key = draft.idempotencyKey ?? createKey('helpdesk-fake', 'createTicket', `${draft.subject}|${draft.body}`);
    const hit = this.byKey.get(key);
    if (hit) return this.tickets.get(hit) as Ticket;
    const id = `fake-${++this.seq}`;
    const t: Ticket = {
      id,
      subject: draft.subject,
      status: draft.status ?? 'new',
      priority: draft.priority ?? 'normal',
      ...(draft.requesterEmail ? { requesterEmail: draft.requesterEmail } : {}),
      // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
      updatedAt: new Date().toISOString(),
      untrusted: true,
    };
    this.tickets.set(id, t);
    this.byKey.set(key, id);
    return t;
  }

  async addComment(draft: TicketCommentDraft): Promise<TicketComment> {
    if (!this.tickets.has(draft.ticketId)) throw new Error('nieznany bilet');
    const key = draft.idempotencyKey ?? createKey('helpdesk-fake', 'addComment', `${draft.ticketId}|${draft.body}|${draft.isPrivate ?? false}`);
    const hit = this.byKey.get(key);
    if (hit) return this.comments.get(hit) as TicketComment;
    const id = `c${++this.seq}`;
    const c: TicketComment = {
      id,
      ticketId: draft.ticketId,
      body: draft.body,
      private: draft.isPrivate ?? false,
      untrusted: true,
    };
    this.comments.set(id, c);
    this.byKey.set(key, id);
    return c;
  }

  async notify(draft: ChatNotificationDraft): Promise<{ status: 'drafted' | 'sent'; idempotencyKey: string }> {
    const key = draft.idempotencyKey ?? createKey('helpdesk-fake', 'notify', draft.text);
    if (!this.notified.includes(key)) this.notified.push(key);
    return { status: 'sent', idempotencyKey: key };
  }
}
