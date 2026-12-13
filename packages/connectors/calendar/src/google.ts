import { z } from 'zod';
import { callJson, invalid, type HttpDeps } from './http.js';
import type { Answer, CalendarBackend, CalendarEvent, DateRange, EventDraft } from './types.js';

/** https://developers.google.com/calendar/api/v3/reference/events */
export const GOOGLE_API_VERSION = 'v3';
export const GOOGLE_BASE_URL = 'https://www.googleapis.com';
const MAX_PAGES = 20;

const When = z.object({ dateTime: z.string().optional(), date: z.string().optional() });
const Ev = z.object({
  id: z.string(),
  status: z.string().optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  start: When,
  end: When,
  organizer: z.object({ email: z.string().optional() }).optional(),
  attendees: z.array(z.object({ email: z.string(), responseStatus: z.string().optional(), self: z.boolean().optional() })).optional(),
});
const List = z.object({ items: z.array(Ev).optional(), nextPageToken: z.string().optional() });

type GEvent = z.infer<typeof Ev>;
const STATUS = { accepted: 'accepted', declined: 'declined', tentative: 'tentative' } as const;
const RESP: Record<Answer, string> = { accept: 'accepted', tentative: 'tentative', decline: 'declined' };

function map(e: GEvent): CalendarEvent {
  return {
    id: e.id,
    title: e.summary ?? '',
    start: e.start.dateTime ?? e.start.date ?? '',
    end: e.end.dateTime ?? e.end.date ?? '',
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.email,
      status: STATUS[a.responseStatus as keyof typeof STATUS] ?? 'needsAction',
    })),
    ...(e.organizer?.email ? { organizer: e.organizer.email } : {}),
    ...(e.description ? { description: e.description } : {}),
    untrusted: true,
  };
}

export interface GoogleOptions extends HttpDeps {
  calendarId?: string;
}

export class GoogleCalendarBackend implements CalendarBackend {
  private readonly base: string;
  constructor(private readonly o: GoogleOptions) {
    this.base = `/calendar/${GOOGLE_API_VERSION}/calendars/${encodeURIComponent(o.calendarId ?? 'primary')}/events`;
  }

  async list(range: DateRange): Promise<CalendarEvent[]> {
    const out: CalendarEvent[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({
        timeMin: new Date(range.start).toISOString(),
        timeMax: new Date(range.end).toISOString(),
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '250',
      });
      if (pageToken) q.set('pageToken', pageToken);
      const { json } = await callJson(this.o, 'Google Calendar', 'listEvents', { method: 'GET', path: `${this.base}?${q}` }, true);
      const p = List.safeParse(json);
      if (!p.success) throw invalid('Google Calendar', 'listEvents');
      out.push(...(p.data.items ?? []).filter((e) => e.status !== 'cancelled').map(map));
      pageToken = p.data.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  async create(draft: EventDraft, key: string): Promise<CalendarEvent> {
    // id klienta: hex SHA-256 (znaki 0-9a-f mieszcza sie w base32hex a-v0-9, 5-1024 znakow); powtorzenie daje 409.
    const id = key.slice(0, 32);
    const body = {
      id,
      summary: draft.title,
      ...(draft.description ? { description: draft.description } : {}),
      ...(draft.location ? { location: draft.location } : {}),
      start: { dateTime: new Date(draft.start).toISOString() },
      end: { dateTime: new Date(draft.end).toISOString() },
      ...(draft.attendees?.length ? { attendees: draft.attendees.map((email) => ({ email })) } : {}),
    };
    const r = await callJson(
      this.o,
      'Google Calendar',
      'createEvent',
      { method: 'POST', path: `${this.base}?sendUpdates=all`, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      true,
      [409],
    );
    if (r.status === 409) return this.get(id);
    const p = Ev.safeParse(r.json);
    if (!p.success) throw invalid('Google Calendar', 'createEvent');
    return map(p.data);
  }

  private async get(id: string): Promise<CalendarEvent> {
    const { json } = await callJson(this.o, 'Google Calendar', 'getEvent', { method: 'GET', path: `${this.base}/${encodeURIComponent(id)}` }, true);
    const p = Ev.safeParse(json);
    if (!p.success) throw invalid('Google Calendar', 'getEvent');
    return map(p.data);
  }

  /** PATCH nie jest w HttpTransport: GET, zmiana responseStatus wlasnego uczestnika, PUT calego zasobu. */
  async respond(id: string, answer: Answer): Promise<void> {
    const { json } = await callJson(this.o, 'Google Calendar', 'getEvent', { method: 'GET', path: `${this.base}/${encodeURIComponent(id)}` }, true);
    const p = Ev.safeParse(json);
    if (!p.success) throw invalid('Google Calendar', 'getEvent');
    const raw = json as Record<string, unknown> & { attendees?: Array<{ self?: boolean; responseStatus?: string }> };
    const me = raw.attendees?.find((a) => a.self === true);
    if (!me) throw new Error('uzytkownik nie jest uczestnikiem zdarzenia');
    me.responseStatus = RESP[answer];
    await callJson(
      this.o,
      'Google Calendar',
      'respond',
      { method: 'PUT', path: `${this.base}/${encodeURIComponent(id)}?sendUpdates=all`, headers: { 'content-type': 'application/json' }, body: JSON.stringify(raw) },
      true,
    );
  }
}
