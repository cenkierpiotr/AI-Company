export type AttendeeStatus = 'accepted' | 'declined' | 'tentative' | 'needsAction';
export type Answer = 'accept' | 'tentative' | 'decline';

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO 8601 (data albo data-czas). */
  start: string;
  end: string;
  attendees: Array<{ email: string; status: AttendeeStatus }>;
  organizer?: string;
  /** Tresc od strony trzeciej: NIEUFNA, nie trafia do promptu bez guardrails. */
  description?: string;
  untrusted: true;
}

export interface EventDraft {
  title: string;
  start: string;
  end: string;
  attendees?: string[];
  description?: string;
  location?: string;
  /** Wlasny klucz idempotencji; domyslnie SHA-256 z tresci. */
  idempotencyKey?: string;
}

export interface DateRange {
  start: string;
  end: string;
}

export interface CalendarPort {
  listEvents(range: DateRange): Promise<CalendarEvent[]>;
  createEvent(draft: EventDraft): Promise<CalendarEvent>;
  respond(id: string, answer: Answer): Promise<void>;
}

/** Backend jednego dostawcy; walidacje i tryby robi CalendarConnector. */
export interface CalendarBackend {
  list(range: DateRange): Promise<CalendarEvent[]>;
  /** `key`: stabilny klucz idempotencji (hex SHA-256). Powtorzenie nie moze utworzyc drugiego zdarzenia. */
  create(draft: EventDraft, key: string): Promise<CalendarEvent>;
  respond(id: string, answer: Answer): Promise<void>;
}
