import { buildIcal, parseIcalEvents, setPartstat } from './ical.js';
import type { Answer, CalendarBackend, CalendarEvent, DateRange, EventDraft } from './types.js';

/** CalDAV: RFC 4791 (https://www.rfc-editor.org/rfc/rfc4791). Metody REPORT/PROPFIND/PUT idą przez tsdav. */
export interface CalDavObject {
  url: string;
  etag?: string;
  data: string;
}

/** Podzbior API tsdav (DAVClient) uzywany przez konektor; wstrzykiwany, by testowac bez biblioteki. */
export interface CalDavClient {
  fetchCalendarObjects(a: { calendarUrl: string; timeRange: { start: string; end: string } }): Promise<CalDavObject[]>;
  /** PUT z If-None-Match: *; status 412 oznacza, ze obiekt juz istnieje. */
  createCalendarObject(a: { calendarUrl: string; filename: string; iCalString: string }): Promise<{ ok: boolean; status: number }>;
  /** PUT z If-Match: etag. */
  updateCalendarObject(a: { calendarObject: CalDavObject }): Promise<{ ok: boolean; status: number }>;
}

export interface CalDavOptions {
  client: CalDavClient;
  calendarUrl: string;
  /** Adres e-mail wlasciciela kalendarza (do odpowiedzi na zaproszenia i ORGANIZER). */
  selfEmail: string;
}

export class CalDavBackend implements CalendarBackend {
  constructor(private readonly o: CalDavOptions) {}

  async list(range: DateRange): Promise<CalendarEvent[]> {
    const objs = await this.o.client.fetchCalendarObjects({
      calendarUrl: this.o.calendarUrl,
      timeRange: { start: new Date(range.start).toISOString(), end: new Date(range.end).toISOString() },
    });
    return objs.flatMap((o) => parseIcalEvents(o.data));
  }

  async create(draft: EventDraft, key: string): Promise<CalendarEvent> {
    const uid = `${key.slice(0, 32)}@acos`;
    const iCalString = buildIcal({
      uid,
      title: draft.title,
      start: draft.start,
      end: draft.end,
      organizer: this.o.selfEmail,
      ...(draft.attendees ? { attendees: draft.attendees } : {}),
      ...(draft.description ? { description: draft.description } : {}),
      ...(draft.location ? { location: draft.location } : {}),
    });
    const r = await this.o.client.createCalendarObject({ calendarUrl: this.o.calendarUrl, filename: `${key.slice(0, 32)}.ics`, iCalString });
    // 412: obiekt o tej nazwie juz istnieje (powtorzenie), traktowane jako sukces.
    if (!r.ok && r.status !== 412) throw new Error(`CalDAV createEvent: HTTP ${r.status}`);
    const ev = parseIcalEvents(iCalString)[0];
    if (!ev) throw new Error('CalDAV: nie udalo sie zbudowac zdarzenia');
    return ev;
  }

  async respond(id: string, answer: Answer): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
    const now = new Date();
    const objs = await this.o.client.fetchCalendarObjects({
      calendarUrl: this.o.calendarUrl,
      timeRange: { start: new Date(now.getTime() - 366 * 864e5).toISOString(), end: new Date(now.getTime() + 366 * 864e5).toISOString() },
    });
    const obj = objs.find((o) => parseIcalEvents(o.data).some((e) => e.id === id));
    if (!obj) throw new Error('nie znaleziono zdarzenia');
    const updated = setPartstat(obj.data, this.o.selfEmail, answer);
    if (updated === null) throw new Error('uzytkownik nie jest uczestnikiem zdarzenia');
    const r = await this.o.client.updateCalendarObject({ calendarObject: { ...obj, data: updated } });
    if (!r.ok) throw new Error(`CalDAV respond: HTTP ${r.status}`);
  }
}

export interface TsdavLike {
  DAVClient: new (cfg: Record<string, unknown>) => {
    login(): Promise<void>;
    fetchCalendarObjects(a: Record<string, unknown>): Promise<CalDavObject[]>;
    createCalendarObject(a: Record<string, unknown>): Promise<Response>;
    updateCalendarObject(a: Record<string, unknown>): Promise<Response>;
  };
}

/** Adapter na tsdav (zaleznosc w package.json; Z1 robi install). `load` pozwala wstrzyknac modul. */
export async function createTsdavClient(
  cfg: { serverUrl: string; username: string; password: string },
  load: () => Promise<TsdavLike> = () => import('tsdav' as string) as Promise<TsdavLike>,
): Promise<CalDavClient> {
  const { DAVClient } = await load();
  const c = new DAVClient({
    serverUrl: cfg.serverUrl,
    credentials: { username: cfg.username, password: cfg.password },
    authMethod: 'Basic',
    defaultAccountType: 'caldav',
  });
  await c.login();
  const st = (r: Response): { ok: boolean; status: number } => ({ ok: r.ok, status: r.status });
  return {
    fetchCalendarObjects: (a) => c.fetchCalendarObjects({ calendar: { url: a.calendarUrl }, timeRange: a.timeRange }),
    createCalendarObject: async (a) => st(await c.createCalendarObject({ calendar: { url: a.calendarUrl }, filename: a.filename, iCalString: a.iCalString })),
    updateCalendarObject: async (a) => st(await c.updateCalendarObject({ calendarObject: a.calendarObject })),
  };
}
