/**
 * Wspolne typy portu helpdesk/ITSM (K25). Jeden port obsluguje tickety supportu (Zendesk, Freshdesk)
 * oraz zmiany/zdarzenia ITSM (Jira) i powiadomienia (Teams). Tresc przychodzaca jest nieufna.
 */

export type TicketStatus = 'new' | 'open' | 'pending' | 'hold' | 'solved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface TicketDraft {
  subject: string;
  /** Opis w pierwszym komentarzu (dla Jiry: opis zgłoszenia). */
  body: string;
  /** Adres lub identyfikator zglaszajacego (zaleznosc dostawcy). */
  requesterEmail?: string;
  priority?: TicketPriority;
  status?: TicketStatus;
  tags?: string[];
  /** Pola meta/komponentu (Jira: typ zgłoszenia, projekt). Bezwzglednie wlasny rekord. */
  like?: TicketLikeShape;
  /** Wlasny klucz idempotencji; domyslnie SHA-256 z tresci. */
  idempotencyKey?: string;
}

/**
 * Opcjonalny kontekst dla dostawcow rozniajacych sie modelem (Jira: projekt i typ zgłoszenia).
 * Nieobecny = wartosci z opcji backendu.
 */
export interface TicketLikeShape {
  projectKey?: string;
  issueType?: string;
}

export interface Ticket {
  id: string;
  subject: string;
  status: string;
  priority?: string;
  requesterEmail?: string;
  updatedAt?: string;
  url?: string;
  /** Tresc i metadane od strony trzeciej: NIEUFNE, nie trafia do promptu bez guardrails. */
  untrusted: true;
}

export interface ListTicketsOptions {
  /** Filtr zmian od daty (ISO 8601); brak = wszystkie dostepne w paginacji. */
  updatedSince?: string;
  /** Filtr zglaszajacego (adres e-mail). */
  requesterEmail?: string;
  /** Maksymalna liczba stron do przejscia (ochrona przed dlugim pobieraniem). */
  maxPages?: number;
}

export interface TicketCommentDraft {
  ticketId: string;
  body: string;
  /** Wewnetrzna notatka (nie klient). Domyslnie false. */
  isPrivate?: boolean;
  idempotencyKey?: string;
}

export interface TicketComment {
  id: string;
  ticketId: string;
  body: string;
  private: boolean;
  untrusted: true;
}

export interface ChatNotificationDraft {
  text: string;
  title?: string;
  /** Idempotencja powiadomienia (np. wiadomosc MessageCard z ID korelacji). */
  idempotencyKey?: string;
}

/** Wynik zapisu w trybie draft (szkic, bez sieci). */
export interface DraftReceipt {
  status: 'drafted';
  idempotencyKey: string;
}

/**
 * Port konektora helpdesk/ITSM. Zapis (createTicket, addComment, notify) tylko w trybie execute
 * za bramka; w trybie draft zwraca DraftReceipt (szkic). list/get dzialaja w kazdym trybie.
 */
export interface HelpdeskPort {
  listTickets(options?: ListTicketsOptions): Promise<Ticket[]>;
  getTicket(id: string): Promise<Ticket>;
  createTicket(draft: TicketDraft): Promise<Ticket | DraftReceipt>;
  addComment(draft: TicketCommentDraft): Promise<TicketComment | DraftReceipt>;
  notify(draft: ChatNotificationDraft): Promise<{ status: 'drafted' | 'sent'; idempotencyKey: string }>;
}

/** Backend jednego dostawcy; walidacje i tryby robi HelpdeskConnector. */
export interface HelpdeskBackend {
  /** Krotki identyfikator dostawcy w polu name (helpdesk-zendesk, helpdesk-freshdesk, itsm-jira, chat-teams). */
  readonly provider: string;
  list(options: ListTicketsOptions): Promise<Ticket[]>;
  get(id: string): Promise<Ticket>;
  /** `key`: stabilny klucz idempotencji (hex SHA-256). Powtorzenie nie moze utworzyc drugiego biletu. */
  create(draft: TicketDraft, key: string): Promise<Ticket>;
  comment(draft: TicketCommentDraft, key: string): Promise<TicketComment>;
  notify(draft: ChatNotificationDraft, key: string): Promise<{ status: 'sent'; httpStatus: number }>;
}
