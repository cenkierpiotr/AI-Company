import { z } from 'zod';
import { callJson, invalid, type HttpDeps } from './http.js';
import type {
  HelpdeskBackend,
  ListTicketsOptions,
  Ticket,
  TicketComment,
  TicketCommentDraft,
  TicketDraft,
} from './types.js';

/**
 * Zendesk REST API v2. https://developer.zendesk.com/api-reference/ticketing/tickets/tickets/ (odczyt 2026-12-12)
 * Auth: Basic (email + token API) lub Bearer (token) - wstrzykiwane przez AuthSource.
 * Bazowy host: https://<domena>.zendesk.com ; sciezki pod /api/v2/.
 * UWAGA idempotencja: Zendesk NIE ma serwera-side dedup ticketa (external_id NIE jest unikalne per konto,
 * "may return multiple tickets"). Dedykowany jest na poziomie konektora/outbox (patrz ADR-0053).
 */
export const ZENDESK_API_VERSION = 'v2';
const MAX_PAGES = 50;
const PER_PAGE = 100;

const TicketSchema = z.object({
  id: z.union([z.string(), z.number()]).transform((v) => String(v)),
  subject: z.string().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  requester_id: z.number().optional(),
  updated_at: z.string().optional(),
  url: z.string().optional(),
});
const ListSchema = z.object({ tickets: z.array(TicketSchema).optional(), meta: z.object({ total: z.number().optional() }).optional() });

function map(t: z.infer<typeof TicketSchema>): Ticket {
  return {
    id: t.id,
    subject: t.subject ?? '',
    status: t.status ?? 'new',
    priority: t.priority,
    updatedAt: t.updated_at,
    url: t.url,
    untrusted: true,
  };
}

export interface ZendeskOptions extends HttpDeps {
  base?: string;
}

export class ZendeskBackend implements HelpdeskBackend {
  readonly provider = 'helpdesk-zendesk';
  private readonly base = '/api/v2';
  constructor(private readonly _o: ZendeskOptions) {}

  async list(options: ListTicketsOptions): Promise<Ticket[]> {
    const out: Ticket[] = [];
    for (let page = 1; page <= Math.min(options.maxPages ?? MAX_PAGES, MAX_PAGES); page++) {
      const q = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
      if (options.updatedSince) q.set('sort_by', 'updated_at');
      if (options.requesterEmail) q.set('requester_email', options.requesterEmail);
      const { json } = await callJson(this._o, 'Zendesk', 'listTickets', { method: 'GET', path: `${this.base}/tickets?${q}` }, true);
      const p = ListSchema.safeParse(json);
      if (!p.success) throw invalid('Zendesk', 'listTickets');
      const tickets = p.data.tickets ?? [];
      out.push(...tickets.map(map));
      if (tickets.length < PER_PAGE) break;
    }
    return out;
  }

  async get(id: string): Promise<Ticket> {
    const { json } = await callJson(this._o, 'Zendesk', 'getTicket', { method: 'GET', path: `${this.base}/tickets/${encodeURIComponent(id)}` }, true);
    const p = TicketSchema.safeParse((json as { ticket?: unknown })?.ticket ?? json);
    if (!p.success) throw invalid('Zendesk', 'getTicket');
    return map(p.data);
  }

  /**
   * `key` trafia jako external_id (link do lokalnego rekordu, NIE unikalny per konto - patrz doc);
   * realny dedup powtórzeń jest po stronie konektora/process (outbox), nie dostawcy.
   */
  async create(draft: TicketDraft, key: string): Promise<Ticket> {
    const body = {
      ticket: {
        subject: draft.subject,
        comment: { body: draft.body },
        external_id: key,
        ...(draft.priority ? { priority: draft.priority } : {}),
        ...(draft.status ? { status: draft.status } : {}),
        ...(draft.tags?.length ? { tags: draft.tags } : {}),
        ...(draft.requesterEmail ? { requester: { name: draft.requesterEmail.split('@')[0] ?? draft.subject, email: draft.requesterEmail } } : {}),
      },
    };
    const { json } = await callJson(
      this._o,
      'Zendesk',
      'createTicket',
      { method: 'POST', path: `${this.base}/tickets`, body: JSON.stringify(body) },
      false,
    );
    // odpowiedz create to { ticket: {...}, audit: {...} } - bierzemy .ticket.
    const p = TicketSchema.safeParse((json as { ticket?: unknown })?.ticket ?? json);
    if (!p.success) throw invalid('Zendesk', 'createTicket');
    return map(p.data);
  }

  async comment(draft: TicketCommentDraft, key: string): Promise<TicketComment> {
    const body = { comment: { body: draft.body, public_comment: !draft.isPrivate } };
    const { json } = await callJson(
      this._o,
      'Zendesk',
      'addComment',
      { method: 'POST', path: `${this.base}/tickets/${encodeURIComponent(draft.ticketId)}/comments`, body: JSON.stringify(body) },
      false,
    );
    const c = z.object({ id: z.union([z.string(), z.number()]).optional(), body: z.string().optional() }).safeParse(json);
    if (!c.success) throw invalid('Zendesk', 'addComment');
    return {
      id: c.data.id ? String(c.data.id) : key.slice(0, 8),
      ticketId: draft.ticketId,
      body: c.data.body ?? draft.body,
      private: !!draft.isPrivate,
      untrusted: true,
    };
  }

  async notify(): Promise<{ status: 'sent'; httpStatus: number }> {
    throw new Error('Zendesk nie jest kanalem powiadomien (patrz Teams)');
  }
}
