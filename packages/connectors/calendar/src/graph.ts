import { z } from 'zod';
import { callJson, invalid, type HttpDeps } from './http.js';
import type { Answer, AttendeeStatus, CalendarBackend, CalendarEvent, DateRange, EventDraft } from './types.js';

/** https://learn.microsoft.com/en-us/graph/api/resources/event (wersja v1.0 w sciezce). */
export const GRAPH_API_VERSION = 'v1.0';
export const GRAPH_BASE_URL = 'https://graph.microsoft.com';
const MAX_PAGES = 20;
const PREFER = 'outlook.timezone="UTC"';

const When = z.object({ dateTime: z.string(), timeZone: z.string().optional() });
const Ev = z.object({
  id: z.string(),
  subject: z.string().nullable().optional(),
  bodyPreview: z.string().nullable().optional(),
  start: When,
  end: When,
  isCancelled: z.boolean().optional(),
  organizer: z.object({ emailAddress: z.object({ address: z.string().optional() }) }).optional(),
  attendees: z
    .array(z.object({ emailAddress: z.object({ address: z.string().optional() }), status: z.object({ response: z.string().optional() }).optional() }))
    .optional(),
});
const List = z.object({ value: z.array(Ev), '@odata.nextLink': z.string().optional() });

const STATUS: Record<string, AttendeeStatus> = { accepted: 'accepted', declined: 'declined', tentativelyAccepted: 'tentative' };
const ACTION: Record<Answer, string> = { accept: 'accept', tentative: 'tentativelyAccept', decline: 'decline' };

const utc = (s: string): string => (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s.replace(/\.\d+$/, '')}Z`);

function map(e: z.infer<typeof Ev>): CalendarEvent {
  return {
    id: e.id,
    title: e.subject ?? '',
    start: utc(e.start.dateTime),
    end: utc(e.end.dateTime),
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.emailAddress.address ?? '',
      status: STATUS[a.status?.response ?? ''] ?? 'needsAction',
    })),
    ...(e.organizer?.emailAddress.address ? { organizer: e.organizer.emailAddress.address } : {}),
    ...(e.bodyPreview ? { description: e.bodyPreview } : {}),
    untrusted: true,
  };
}

export class GraphCalendarBackend implements CalendarBackend {
  constructor(private readonly o: HttpDeps) {}

  async list(range: DateRange): Promise<CalendarEvent[]> {
    const out: CalendarEvent[] = [];
    const q = new URLSearchParams({
      startDateTime: new Date(range.start).toISOString(),
      endDateTime: new Date(range.end).toISOString(),
      $top: '100',
    });
    let path: string | null = `/${GRAPH_API_VERSION}/me/calendarView?${q}`;
    for (let page = 0; path && page < MAX_PAGES; page++) {
      const { json } = await callJson(this.o, 'Microsoft Graph', 'listEvents', { method: 'GET', path, headers: { prefer: PREFER } }, true);
      const p = List.safeParse(json);
      if (!p.success) throw invalid('Microsoft Graph', 'listEvents');
      out.push(...p.data.value.filter((e) => !e.isCancelled).map(map));
      path = null;
      const next = p.data['@odata.nextLink'];
      if (next) {
        const u = new URL(next);
        if (u.origin !== GRAPH_BASE_URL) throw new Error('nextLink wskazuje inny host');
        path = u.pathname + u.search;
      }
    }
    return out;
  }

  async create(draft: EventDraft, key: string): Promise<CalendarEvent> {
    // transactionId (do 255 znakow): Graph nie tworzy drugiego zdarzenia dla tego samego transactionId.
    const body = {
      subject: draft.title,
      transactionId: key.slice(0, 64),
      start: { dateTime: new Date(draft.start).toISOString().replace('Z', ''), timeZone: 'UTC' },
      end: { dateTime: new Date(draft.end).toISOString().replace('Z', ''), timeZone: 'UTC' },
      ...(draft.description ? { body: { contentType: 'text', content: draft.description } } : {}),
      ...(draft.location ? { location: { displayName: draft.location } } : {}),
      ...(draft.attendees?.length
        ? { attendees: draft.attendees.map((address) => ({ emailAddress: { address }, type: 'required' })) }
        : {}),
    };
    const { json } = await callJson(
      this.o,
      'Microsoft Graph',
      'createEvent',
      { method: 'POST', path: `/${GRAPH_API_VERSION}/me/events`, headers: { 'content-type': 'application/json', prefer: PREFER }, body: JSON.stringify(body) },
      true,
    );
    const p = Ev.safeParse(json);
    if (!p.success) throw invalid('Microsoft Graph', 'createEvent');
    return map(p.data);
  }

  /** Odpowiedz jest naturalnie idempotentna (ten sam stan odpowiedzi); 202 bez tresci. */
  async respond(id: string, answer: Answer): Promise<void> {
    await callJson(
      this.o,
      'Microsoft Graph',
      'respond',
      {
        method: 'POST',
        path: `/${GRAPH_API_VERSION}/me/events/${encodeURIComponent(id)}/${ACTION[answer]}`,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sendResponse: true }),
      },
      true,
    );
  }
}
