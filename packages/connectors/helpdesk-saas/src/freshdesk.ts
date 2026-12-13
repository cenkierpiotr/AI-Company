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
 * Freshdesk API v2. https://developers.freshdesk.com/api/ (odczyt 2026-12-12)
 * Auth: Basic (user API key jako login, haslo dowolne) - wstrzykiwane przez AuthSource.
 * Host: https://<domena>.freshdesk.com ; sciezki pod /api/v2/.
 * Paginacja: page=N, max 100 per_page (domyslnie 30); naglowek link z nastepna strona.
 * Limity per plan (np. Growth 100/min, Pro 400/min), 429 z naglowkiem Retry-After.
 * UWAGA idempotencja: unique_external_id identyfikuje KONTAKT (requester), nie bilet; brak
 * serwerowego dedup biletu (patrz ADR-0053 - dedup po stronie konektora).
 */
export const FRESHDESK_API_VERSION = 'v2';
const MAX_PAGES = 50;
const PER_PAGE = 100;
/** Statusy Freshdesk (liczbowe) i mapowanie na slownik ACOS. */
const FD_STATUS: Record<string, number> = { new: 2, open: 2, pending: 3, hold: 4, solved: 5, closed: 1 };
const FD_STATUS_REV: Record<number, string> = { 1: 'closed', 2: 'open', 3: 'pending', 4: 'hold', 5: 'solved', 6: 'new', 7: 'new' };
const FD_PRIO: Record<string, number> = { low: 1, normal: 2, high: 3, urgent: 4 };

const TicketSchema = z.object({
  id: z.number().transform((v) => String(v)),
  subject: z.string().nullable().optional(),
  description_text: z.string().nullable().optional(),
  status: z.number().optional(),
  priority: z.number().optional(),
  requester_email: z.string().nullable().optional(),
  updated_at: z.string().optional(),
});

function map(t: z.infer<typeof TicketSchema>): Ticket {
  return {
    id: t.id,
    subject: t.subject ?? '',
    status: t.status !== undefined ? (FD_STATUS_REV[t.status] ?? String(t.status)) : 'new',
    priority: t.priority !== undefined ? String(t.priority) : undefined,
    ...(t.requester_email ? { requesterEmail: t.requester_email } : {}),
    updatedAt: t.updated_at,
    untrusted: true,
  };
}

export interface FreshdeskOptions extends HttpDeps {
  base?: string;
}

export class FreshdeskBackend implements HelpdeskBackend {
  readonly provider = 'helpdesk-freshdesk';
  private readonly base = '/api/v2';
  constructor(private readonly _o: FreshdeskOptions) {}

  async list(options: ListTicketsOptions): Promise<Ticket[]> {
    const out: Ticket[] = [];
    for (let page = 1; page <= Math.min(options.maxPages ?? MAX_PAGES, MAX_PAGES); page++) {
      const q = new URLSearchParams({ page: String(page), per_page: String(PER_PAGE) });
      if (options.updatedSince) q.set('updated_since', options.updatedSince);
      if (options.requesterEmail) q.set('email', options.requesterEmail);
      const { json } = await callJson(this._o, 'Freshdesk', 'listTickets', { method: 'GET', path: `${this.base}/tickets?${q}` }, true);
      const p = z.array(TicketSchema).safeParse(json);
      if (!p.success) throw invalid('Freshdesk', 'listTickets');
      out.push(...p.data.map(map));
      if (p.data.length < PER_PAGE) break;
    }
    return out;
  }

  async get(id: string): Promise<Ticket> {
    const { json } = await callJson(this._o, 'Freshdesk', 'getTicket', { method: 'GET', path: `${this.base}/tickets/${encodeURIComponent(id)}?include=description` }, true);
    const p = TicketSchema.safeParse(json);
    if (!p.success) throw invalid('Freshdesk', 'getTicket');
    return map(p.data);
  }

  /**
   * Brak serwerowego dedup biletu: powtorzenie POST tworzy drugi bilet (spec Freshdesk) - dlatego
   * wywolanie NIE jest idempotentne na retry (zapis lokalny z `key` chroni przy outbox).
   */
  async create(draft: TicketDraft, _key: string): Promise<Ticket> {
    const body = {
      subject: draft.subject,
      description: `<div>${draft.body.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c] ?? c)}</div>`,
      ...(draft.requesterEmail ? { email: draft.requesterEmail } : {}),
      ...(draft.status ? { status: FD_STATUS[draft.status] ?? 2 } : {}),
      ...(draft.priority ? { priority: FD_PRIO[draft.priority] ?? 2 } : {}),
      ...(draft.tags?.length ? { tags: draft.tags } : {}),
      ...(draft.like?.projectKey ? { group_id: Number(draft.like.projectKey) || undefined } : {}),
    };
    const { json } = await callJson(
      this._o,
      'Freshdesk',
      'createTicket',
      { method: 'POST', path: `${this.base}/tickets`, body: JSON.stringify(body) },
      false,
    );
    const p = TicketSchema.safeParse(json);
    if (!p.success) throw invalid('Freshdesk', 'createTicket');
    return map(p.data);
  }

  async comment(draft: TicketCommentDraft, key: string): Promise<TicketComment> {
    // POST /api/v2/tickets/[id]/notes - notatka (prywatna); /reply - odpowiedz publiczna.
    const kind = draft.isPrivate ? 'notes' : 'reply';
    const body = { body: draft.body, private: draft.isPrivate ?? false };
    const { json } = await callJson(
      this._o,
      'Freshdesk',
      'addComment',
      { method: 'POST', path: `${this.base}/tickets/${encodeURIComponent(draft.ticketId)}/${kind}`, body: JSON.stringify(body) },
      false,
    );
    const c = z.object({ id: z.number().transform(String).optional() }).safeParse(json);
    if (!c.success) throw invalid('Freshdesk', 'addComment');
    return {
      id: c.data.id ?? key.slice(0, 8),
      ticketId: draft.ticketId,
      body: draft.body,
      private: !!draft.isPrivate,
      untrusted: true,
    };
  }

  async notify(): Promise<{ status: 'sent'; httpStatus: number }> {
    throw new Error('Freshdesk nie jest kanalem powiadomien (patrz Teams)');
  }
}
