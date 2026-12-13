import { createHash } from 'node:crypto';
import { assertMode, ModeViolationError, type Connector, type ConnectorMode, type ModeGates } from '@acos/connector-sdk';
import type { Answer, CalendarBackend, CalendarEvent, CalendarPort, DateRange, EventDraft } from './types.js';

export * from './types.js';
export { API_VERSION, connectorManifest } from './manifest.js';
export { GoogleCalendarBackend, GOOGLE_API_VERSION, GOOGLE_BASE_URL, type GoogleOptions } from './google.js';
export { GraphCalendarBackend, GRAPH_API_VERSION, GRAPH_BASE_URL } from './graph.js';
export { CalDavBackend, createTsdavClient, type CalDavClient, type CalDavObject, type CalDavOptions } from './caldav.js';
export { buildIcal, parseIcalEvents, setPartstat } from './ical.js';
export type { HttpDeps, TokenSource } from './http.js';

const MAX_RANGE_MS = 366 * 864e5;
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export function eventKey(d: EventDraft): string {
  const atts = [...(d.attendees ?? [])].map((a) => a.toLowerCase()).sort().join(',');
  const t = (s: string): string => new Date(s).toISOString();
  return createHash('sha256').update(`calendar|${d.title}|${t(d.start)}|${t(d.end)}|${atts}`).digest('hex');
}

function checkRange(r: DateRange): void {
  const a = new Date(r.start).getTime();
  const b = new Date(r.end).getTime();
  if (Number.isNaN(a) || Number.isNaN(b) || a >= b) throw new Error('niepoprawny zakres dat');
  if (b - a > MAX_RANGE_MS) throw new Error('zakres dluzszy niz 366 dni');
}

function checkDraft(d: EventDraft): void {
  checkRange({ start: d.start, end: d.end });
  if (!d.title.trim()) throw new Error('brak tytulu');
  for (const a of d.attendees ?? []) if (!EMAIL.test(a)) throw new Error('niepoprawny adres uczestnika');
}

export interface CalendarOptions {
  backend: CalendarBackend;
  /** Nazwa dostawcy w polu name: calendar-google, calendar-graph, calendar-caldav. */
  provider?: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
}

/**
 * Konektor `both`: odczyt dziala w kazdym trybie; zapisy (createEvent, respond) tylko w execute
 * z bramka executeAllowed (assertMode, fail closed). Tresc zdarzen jest nieufna (untrusted).
 */
export class CalendarConnector implements Connector, CalendarPort {
  readonly name: string;
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  constructor(private readonly o: CalendarOptions) {
    this.name = o.provider ?? 'calendar';
    this.mode = o.mode ?? 'draft';
    if (this.mode !== 'read') assertMode('out', this.mode, o.gates);
  }

  async listEvents(range: DateRange): Promise<CalendarEvent[]> {
    checkRange(range);
    return this.o.backend.list(range);
  }

  async createEvent(draft: EventDraft): Promise<CalendarEvent> {
    this.requireExecute('createEvent');
    checkDraft(draft);
    return this.o.backend.create(draft, draft.idempotencyKey ?? eventKey(draft));
  }

  async respond(id: string, answer: Answer): Promise<void> {
    this.requireExecute('respond');
    if (!id) throw new Error('brak id zdarzenia');
    return this.o.backend.respond(id, answer);
  }

  private requireExecute(what: string): void {
    if (this.mode !== 'execute') throw new ModeViolationError(`${what} wymaga trybu execute`);
    assertMode('out', this.mode, this.o.gates);
  }
}

/** Atrapa w pamieci (bez sieci); idempotentna po kluczu. */
export class FakeCalendarConnector implements Connector, CalendarPort {
  readonly name = 'calendar';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly events = new Map<string, CalendarEvent>();
  readonly answers = new Map<string, Answer>();
  private readonly byKey = new Map<string, string>();
  private seq = 0;

  async listEvents(range: DateRange): Promise<CalendarEvent[]> {
    checkRange(range);
    const a = new Date(range.start).getTime();
    const b = new Date(range.end).getTime();
    return [...this.events.values()].filter((e) => new Date(e.start).getTime() < b && new Date(e.end).getTime() > a);
  }

  async createEvent(draft: EventDraft): Promise<CalendarEvent> {
    checkDraft(draft);
    const k = draft.idempotencyKey ?? eventKey(draft);
    const hit = this.byKey.get(k);
    if (hit) return this.events.get(hit) as CalendarEvent;
    const id = `fake-${++this.seq}`;
    const ev: CalendarEvent = {
      id,
      title: draft.title,
      start: new Date(draft.start).toISOString(),
      end: new Date(draft.end).toISOString(),
      attendees: (draft.attendees ?? []).map((email) => ({ email, status: 'needsAction' as const })),
      untrusted: true,
    };
    this.events.set(id, ev);
    this.byKey.set(k, id);
    return ev;
  }

  async respond(id: string, answer: Answer): Promise<void> {
    if (!this.events.has(id)) throw new Error('nieznane zdarzenie');
    this.answers.set(id, answer);
  }
}
