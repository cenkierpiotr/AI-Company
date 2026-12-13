import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ConnectorApiError,
  ModeViolationError,
  RecordingTransport,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RecordedExchange,
} from '@acos/connector-sdk';
import {
  CalDavBackend,
  CalendarConnector,
  FakeCalendarConnector,
  GoogleCalendarBackend,
  GraphCalendarBackend,
  connectorManifest,
  eventKey,
  parseIcalEvents,
  type CalDavClient,
  type CalDavObject,
  type EventDraft,
} from '../src/index.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/responses.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const res = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  body: body === null ? '' : JSON.stringify(body),
});

class Scripted implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly queue: HttpResponse[]) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    const r = this.queue.shift();
    if (!r) throw new Error('brak odpowiedzi w kolejce');
    return r;
  }
}

const TOKEN = 'ya29.FAKE_TOKEN';
const tokens = { getAccessToken: async () => TOKEN };
const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => {
  sleeps.push(ms);
};
const deps = (t: HttpTransport) => ({ transport: t, tokens, correlationId: () => 'c1', sleep });
const range = { start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' };
const draft: EventDraft = { title: 'Demo', start: '2026-12-20T09:00:00Z', end: '2026-12-20T09:30:00Z', attendees: ['klient@example.com'] };
const exec = (backend: ConstructorParameters<typeof CalendarConnector>[0]['backend']): CalendarConnector =>
  new CalendarConnector({ backend, mode: 'execute', gates: { executeAllowed: true } });

describe('manifest', () => {
  it('flaga i tryby', () => {
    expect(connectorManifest.flag).toBe('ACOS_CALENDAR_ENABLED');
    expect(connectorManifest.apiVersion).toContain('v3');
    expect(connectorManifest.apiVersion).toContain('v1.0');
  });
});

describe('tryby', () => {
  it('draft nie wykonuje zapisow i nie dotyka sieci', async () => {
    const t = new Scripted([]);
    const c = new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)) });
    await expect(c.createEvent(draft)).rejects.toBeInstanceOf(ModeViolationError);
    await expect(c.respond('x', 'accept')).rejects.toBeInstanceOf(ModeViolationError);
    expect(t.calls).toHaveLength(0);
  });
  it('execute bez bramki jest zablokowany', () => {
    expect(() => new CalendarConnector({ backend: new FakeCalendarConnector() as never, mode: 'execute' })).toThrow(ModeViolationError);
  });
  it('odczyt dziala w trybie read', async () => {
    const t = new Scripted([res(200, fx.googleList2)]);
    const c = new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' });
    expect(await c.listEvents(range)).toHaveLength(1);
  });
  it('niepoprawny zakres i uczestnik', async () => {
    const c = exec(new GoogleCalendarBackend(deps(new Scripted([]))));
    await expect(c.listEvents({ start: range.end, end: range.start })).rejects.toThrow('zakres');
    await expect(c.listEvents({ start: '2020-01-01', end: '2026-01-01' })).rejects.toThrow('366');
    await expect(c.createEvent({ ...draft, attendees: ['zly adres'] })).rejects.toThrow('uczestnika');
  });
});

describe('Google Calendar', () => {
  it('lista: wersja v3 w sciezce, Bearer, paginacja, pomija anulowane, tresc nieufna', async () => {
    const t = new Scripted([res(200, fx.googleList1), res(200, fx.googleList2)]);
    const evs = await new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' }).listEvents(range);
    expect(evs.map((e) => e.id)).toEqual(['abc123def4', 'zzz99']);
    expect(evs[0]?.untrusted).toBe(true);
    expect(evs[0]?.attendees[1]?.status).toBe('accepted');
    expect(t.calls[0]?.path.startsWith('/calendar/v3/calendars/primary/events?')).toBe(true);
    expect(t.calls[0]?.path).toContain('singleEvents=true');
    expect(t.calls[1]?.path).toContain('pageToken=TOKEN2');
    expect(t.calls[0]?.headers?.authorization).toBe(`Bearer ${TOKEN}`);
  });
  it('429 z Retry-After, potem sukces', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, { error: 'rate' }, { 'retry-after': '7' }), res(200, fx.googleList2)]);
    await new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' }).listEvents(range);
    expect(sleeps).toEqual([7000]);
  });
  it('5xx z retry, a po wyczerpaniu blad UNAVAILABLE', async () => {
    const t = new Scripted([res(503, {}), res(503, {}), res(503, {})]);
    const p = new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' }).listEvents(range);
    await expect(p).rejects.toMatchObject({ actionable: { code: 'UNAVAILABLE' } });
    expect(t.calls).toHaveLength(3);
  });
  it('4xx mapowane przez mapHttpError, bez retry', async () => {
    const t = new Scripted([res(401, {})]);
    const p = new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' }).listEvents(range);
    await expect(p).rejects.toBeInstanceOf(ConnectorApiError);
    await expect(Promise.resolve(t.calls.length)).resolves.toBe(1);
  });
  it('pusta odpowiedz = pusta lista', async () => {
    const t = new Scripted([res(200, {})]);
    expect(await new CalendarConnector({ backend: new GoogleCalendarBackend(deps(t)), mode: 'read' }).listEvents(range)).toEqual([]);
  });
  it('create: to samo dwa razy = to samo id klienta; 409 zwraca istniejace zdarzenie', async () => {
    const t = new Scripted([res(200, fx.googleCreated), res(409, {}), res(200, fx.googleCreated)]);
    const c = exec(new GoogleCalendarBackend(deps(t)));
    const a = await c.createEvent(draft);
    const b = await c.createEvent({ ...draft });
    expect(a.id).toBe(b.id);
    const ids = t.calls.filter((x) => x.method === 'POST').map((x) => (JSON.parse(x.body ?? '{}') as { id: string }).id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toMatch(/^[0-9a-v]{5,}$/);
    expect(t.calls[2]?.method).toBe('GET');
  });
  it('respond: GET, zmiana self i PUT', async () => {
    const t = new Scripted([res(200, (fx.googleList1 as { items: unknown[] }).items[0]), res(200, {})]);
    await exec(new GoogleCalendarBackend(deps(t))).respond('abc123def4', 'accept');
    const put = JSON.parse(t.calls[1]?.body ?? '{}') as { attendees: Array<{ self?: boolean; responseStatus: string }> };
    expect(t.calls[1]?.method).toBe('PUT');
    expect(put.attendees.find((a) => a.self)?.responseStatus).toBe('accepted');
  });
});

describe('Microsoft Graph', () => {
  it('lista: v1.0, Prefer UTC, paginacja nextLink, pomija anulowane', async () => {
    const t = new Scripted([res(200, fx.graphList1), res(200, fx.graphList2)]);
    const evs = await new CalendarConnector({ backend: new GraphCalendarBackend(deps(t)), mode: 'read' }).listEvents(range);
    expect(evs).toHaveLength(1);
    expect(evs[0]?.start).toBe('2026-12-15T09:00:00Z');
    expect(evs[0]?.attendees[0]?.status).toBe('tentative');
    expect(t.calls[0]?.path.startsWith('/v1.0/me/calendarView?')).toBe(true);
    expect(t.calls[0]?.headers?.prefer).toContain('UTC');
    expect(t.calls[1]?.path).toContain('skip=100');
  });
  it('nextLink na obcy host jest odrzucony', async () => {
    const t = new Scripted([res(200, { value: [], '@odata.nextLink': 'https://evil.example/v1.0/x' })]);
    await expect(new GraphCalendarBackend(deps(t)).list(range)).rejects.toThrow('inny host');
  });
  it('429 z Retry-After i 4xx', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, {}, { 'retry-after': '3' }), res(200, { value: [] }), res(403, {})]);
    const b = new GraphCalendarBackend(deps(t));
    await b.list(range);
    expect(sleeps).toEqual([3000]);
    await expect(b.list(range)).rejects.toMatchObject({ actionable: { code: 'FORBIDDEN' } });
  });
  it('create: transactionId ten sam przy powtorzeniu', async () => {
    const t = new Scripted([res(201, fx.graphCreated), res(201, fx.graphCreated)]);
    const c = exec(new GraphCalendarBackend(deps(t)));
    await c.createEvent(draft);
    await c.createEvent({ ...draft });
    const tx = t.calls.map((x) => (JSON.parse(x.body ?? '{}') as { transactionId: string }).transactionId);
    expect(tx[0]).toBe(tx[1]);
    expect(tx[0]).toBe(eventKey(draft).slice(0, 64));
  });
  it('respond: POST /me/events/{id}/tentativelyAccept, 202 bez tresci', async () => {
    const t = new Scripted([{ status: 202, headers: {}, body: '' }]);
    await exec(new GraphCalendarBackend(deps(t))).respond('AAMk=', 'tentative');
    expect(t.calls[0]?.path).toBe('/v1.0/me/events/AAMk%3D/tentativelyAccept');
  });
});

class FakeDav implements CalDavClient {
  objects: CalDavObject[] = [{ url: '/cal/uid-1.ics', etag: 'e1', data: fx.ical as string }];
  created: string[] = [];
  async fetchCalendarObjects(): Promise<CalDavObject[]> {
    return this.objects;
  }
  async createCalendarObject(a: { filename: string; iCalString: string }): Promise<{ ok: boolean; status: number }> {
    if (this.created.includes(a.filename)) return { ok: false, status: 412 };
    this.created.push(a.filename);
    return { ok: true, status: 201 };
  }
  async updateCalendarObject(a: { calendarObject: CalDavObject }): Promise<{ ok: boolean; status: number }> {
    this.objects = [a.calendarObject];
    return { ok: true, status: 204 };
  }
}

describe('CalDAV', () => {
  const mk = (dav: FakeDav) => new CalDavBackend({ client: dav, calendarUrl: '/cal/', selfEmail: 'ja@example.com' });
  it('parsuje iCalendar (RFC 4791)', () => {
    const [e] = parseIcalEvents(fx.ical as string);
    expect(e).toMatchObject({ id: 'uid-1@example.com', title: 'Spotkanie, kwartalne', start: '2026-12-15T10:00:00Z', organizer: 'szef@example.com', untrusted: true });
    expect(e?.attendees.map((a) => a.status)).toEqual(['needsAction', 'accepted']);
  });
  it('lista i respond zmienia PARTSTAT tylko wlasciciela', async () => {
    const dav = new FakeDav();
    const c = exec(mk(dav));
    expect(await c.listEvents(range)).toHaveLength(1);
    await c.respond('uid-1@example.com', 'accept');
    const [e] = parseIcalEvents(dav.objects[0]?.data ?? '');
    expect(e?.attendees.map((a) => a.status)).toEqual(['accepted', 'accepted']);
    await expect(c.respond('brak', 'accept')).rejects.toThrow('nie znaleziono');
  });
  it('create dwa razy = jeden obiekt (412 to sukces)', async () => {
    const dav = new FakeDav();
    const c = exec(mk(dav));
    const a = await c.createEvent(draft);
    const b = await c.createEvent({ ...draft });
    expect(a.id).toBe(b.id);
    expect(dav.created).toHaveLength(1);
  });
});

describe('Fake i sekrety', () => {
  it('Fake jest idempotentny', async () => {
    const f = new FakeCalendarConnector();
    const a = await f.createEvent(draft);
    expect((await f.createEvent({ ...draft })).id).toBe(a.id);
    expect(f.events.size).toBe(1);
    expect(await f.listEvents(range)).toHaveLength(1);
  });
  it('nagranie nie zawiera tokenu', async () => {
    const t = new Scripted([res(200, fx.googleList2)]);
    const rec: RecordedExchange[] = [];
    await new GoogleCalendarBackend(deps(new RecordingTransport(t, (e) => rec.push(e)))).list(range);
    expect(JSON.stringify(rec)).not.toContain(TOKEN);
  });
});
