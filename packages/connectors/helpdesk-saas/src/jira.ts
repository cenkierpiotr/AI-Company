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
 * Jira Cloud REST API v3 (ITSM/zmiany). https://docs.atlassian.com/api/jira/REST/v3 (odczyt 2026-12-12)
 * Auth: Bearer (scoped token) lub Basic (email + API token) - wstrzykiwane przez AuthSource.
 * Host: https://<domena>.atlassian.net ; sciezki pod /rest/api/3/.
 * Create issue: POST /rest/api/3/issue { fields: { project: {key}, issueType: {name}, summary, description, reporter } }.
 * Get issue: GET /rest/api/3/issue/{id}. Add comment: POST /rest/api/3/issue/{id}/comment { html }.
 * Limity: 429 z naglowkiem Retry-After (back off).
 * UWAGA idempotencja: Jira NIE ma serwerowego dedup zgłoszenia; dedup po stronie konektora (patrz ADR-0053).
 */
export const JIRA_API_VERSION = '3';
const MAX_PAGES = 30;
const PER_PAGE = 50;

const IssueSchema = z.object({
  id: z.string().optional(),
  key: z.string().optional(),
  self: z.string().optional(),
  fields: z.object({
    summary: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    status: z.object({ name: z.string().nullable().optional() }).optional(),
    issuetype: z.object({ name: z.string().nullable().optional() }).optional(),
    priority: z.object({ name: z.string().nullable().optional() }).optional(),
    reporter: z.object({ emailAddress: z.string().nullable().optional() }).optional(),
  }).optional(),
});

function map(i: z.infer<typeof IssueSchema>): Ticket {
  const email = i.fields?.reporter?.emailAddress;
  return {
    id: i.key ?? i.id ?? '',
    subject: i.fields?.summary ?? '',
    status: i.fields?.status?.name ?? 'new',
    priority: i.fields?.priority?.name ?? undefined,
    ...(email ? { requesterEmail: email } : {}),
    url: i.self,
    untrusted: true,
  };
}

export interface JiraOptions extends HttpDeps {
  /** Domyślny projekt (Jira wymaga project.key przy create). */
  projectKey: string;
  /** Domyślny typ zgłoszenia (np. "Incident", "Change Request"). */
  issueType?: string;
}

export class JiraBackend implements HelpdeskBackend {
  readonly provider = 'itsm-jira';
  private readonly base = '/rest/api/3';
  constructor(private readonly o: JiraOptions) {
    if (!/^[A-Z0-9]{1,10}$/.test(o.projectKey)) throw new Error('niepoprawny projectKey Jira');
  }

  async list(options: ListTicketsOptions): Promise<Ticket[]> {
    const out: Ticket[] = [];
    for (let page = 0; page < Math.min(options.maxPages ?? MAX_PAGES, MAX_PAGES); page++) {
      const q = new URLSearchParams({
        startAt: String(page * PER_PAGE),
        maxResults: String(PER_PAGE),
        jql: 'ORDER BY created DESC',
      });
      if (options.updatedSince) q.set('jql', `updatedDate >= "${options.updatedSince}" ORDER BY updatedDate DESC`);
      const { json } = await callJson(this.o, 'Jira', 'listTickets', { method: 'GET', path: `${this.base}/issue?${q}` }, true);
      const p = z.object({ issues: z.array(IssueSchema).optional() }).safeParse(json);
      if (!p.success) throw invalid('Jira', 'listTickets');
      const issues = p.data.issues ?? [];
      out.push(...issues.map(map));
      if (issues.length < PER_PAGE) break;
    }
    return out;
  }

  async get(id: string): Promise<Ticket> {
    const { json } = await callJson(this.o, 'Jira', 'getTicket', { method: 'GET', path: `${this.base}/issue/${encodeURIComponent(id)}` }, true);
    const p = IssueSchema.safeParse(json);
    if (!p.success) throw invalid('Jira', 'getTicket');
    return map(p.data);
  }

  async create(draft: TicketDraft, _key: string): Promise<Ticket> {
    const body = {
      fields: {
        project: { key: draft.like?.projectKey ?? this.o.projectKey },
        issueType: { name: draft.like?.issueType ?? this.o.issueType ?? 'Bug' },
        summary: draft.subject,
        description: draft.body,
        ...(draft.requesterEmail ? { reporter: { emailAddress: draft.requesterEmail } } : {}),
      },
    };
    const { json } = await callJson(
      this.o,
      'Jira',
      'createTicket',
      { method: 'POST', path: `${this.base}/issue`, body: JSON.stringify(body) },
      false,
    );
    const p = IssueSchema.safeParse(json);
    if (!p.success) throw invalid('Jira', 'createTicket');
    return map(p.data);
  }

  async comment(draft: TicketCommentDraft, key: string): Promise<TicketComment> {
    const { json } = await callJson(
      this.o,
      'Jira',
      'addComment',
      {
        method: 'POST',
        path: `${this.base}/issue/${encodeURIComponent(draft.ticketId)}/comment`,
        body: JSON.stringify({ html: draft.body }),
      },
      false,
    );
    const c = z.object({ id: z.string().optional() }).safeParse(json);
    if (!c.success) throw invalid('Jira', 'addComment');
    return {
      id: c.data.id ?? key.slice(0, 8),
      ticketId: draft.ticketId,
      body: draft.body,
      private: draft.isPrivate ?? false,
      untrusted: true,
    };
  }

  async notify(): Promise<{ status: 'sent'; httpStatus: number }> {
    throw new Error('Jira nie jest kanalem powiadomien (patrz Teams)');
  }
}
