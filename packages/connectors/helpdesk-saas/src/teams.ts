import { callJson, type HttpDeps } from './http.js';
import type {
  ChatNotificationDraft,
  HelpdeskBackend,
  ListTicketsOptions,
  Ticket,
  TicketComment,
  TicketCommentDraft,
  TicketDraft,
} from './types.js';

/**
 * Microsoft Teams - incoming webhook (Workflows) i Microsoft Graph.
 * https://learn.microsoft.com/microsoftteams/platform/build-in-office-add-ins/using-teams-webhooks (odczyt 2026-12-12)
 * Incoming webhook: POST na unikalny URI (sekret w URL) z cialem MessageCard; odpowiedz 200 z "1".
 * Brak osobnego auth - uwierzytelnienie jest w URL webhooka (z SecretStore, nigdy w kodzie).
 * Limit: ~30 wywolan/min i 60 wiadomosci/h na webhook (okno 30 min); 429 z Retry-After.
 * UWAGA idempotencja: Teams NIE ma serwerowego dedup; dedup po stronie konektora (patrz ADR-0053).
 */
export const TEAMS_WEBHOOK_API_VERSION = 'workflows';
const MSG_CONTEXT = 'https://schema.org/extensions';

export interface TeamsOptions extends HttpDeps {
  /** Sciezka incoming webhooka (zawiera sekret URL; z SecretStore). */
  webhookPath: string;
}

export class TeamsBackend implements HelpdeskBackend {
  readonly provider = 'chat-teams';
  constructor(private readonly o: TeamsOptions) {
    if (!o.webhookPath.startsWith('/')) throw new Error('webhookPath musi zaczynac sie od "/"');
  }

  /** Teams jest kanalem powiadomienia, nie storem ticketa - odczyt pusty. */
  async list(): Promise<Ticket[]> {
    return [];
  }
  async get(): Promise<Ticket> {
    throw new Error('Teams nie przechowuje biletow (to kanal powiadomien)');
  }
  async create(): Promise<Ticket> {
    throw new Error('Teams nie tworzy biletow (patrz Zendesk/Freshdesk/Jira)');
  }
  async comment(): Promise<TicketComment> {
    throw new Error('Teams nie przyjmuje komentarzy biletow');
  }

  async notify(draft: ChatNotificationDraft, _key: string): Promise<{ status: 'sent'; httpStatus: number }> {
    const body = JSON.stringify({
      '@type': 'MessageCard',
      '@context': MSG_CONTEXT,
      summary: draft.title ?? draft.text.slice(0, 40),
      text: draft.text,
    });
    const { status } = await callJson(
      this.o,
      'Teams',
      'notify',
      { method: 'POST', path: this.o.webhookPath, body },
      false,
    );
    return { status: 'sent', httpStatus: status };
  }
}

// typy tylko dla kompletnosci sygnatur
export type { ListTicketsOptions, TicketDraft, TicketCommentDraft };
