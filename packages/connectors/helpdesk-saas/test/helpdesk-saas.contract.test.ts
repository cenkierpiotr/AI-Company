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
  FakeHelpdeskConnector,
  FreshdeskBackend,
  HelpdeskConnector,
  JiraBackend,
  TeamsBackend,
  ZendeskBackend,
  connectorManifest,
  createKey,
  type Ticket,
  type TicketDraft,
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

// Token w naglowku Authorization (Basic / Bearer); RecordingTransport go czyści.
const BASIC = 'Basic ' + Buffer.from('user@firma.pl:APIKEY').toString('base64');
const auth = { authorization: async () => BASIC };
const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => {
  sleeps.push(ms);
};
const deps = (t: HttpTransport) => ({ transport: t, auth, correlationId: () => 'c1', sleep });

const ticket: TicketDraft = { subject: 'My printer is on fire!', body: 'The smoke is very colorful.', requesterEmail: 'jan@firma.pl', priority: 'urgent' };
const zdep = (t: HttpTransport) => new ZendeskBackend(deps(t));
const fdep = (t: HttpTransport) => new FreshdeskBackend(deps(t));
const jdep = (t: HttpTransport) => new JiraBackend({ ...deps(t), projectKey: 'ITSM', issueType: 'Change Request' });
const tdep = (t: HttpTransport) => new TeamsBackend({ ...deps(t), webhookPath: '/flow/incoming/secret/x' });
const exec = (backend: ConstructorParameters<typeof HelpdeskConnector>[0]['backend']): HelpdeskConnector =>
  new HelpdeskConnector({ backend, mode: 'execute', gates: { executeAllowed: true } });
const read = (backend: ConstructorParameters<typeof HelpdeskConnector>[0]['backend']): HelpdeskConnector =>
  new HelpdeskConnector({ backend, mode: 'read' });

describe('manifest', () => {
  it('flaga, tryby, procesy, wersje API dostawcow', () => {
    expect(connectorManifest.flag).toBe('ACOS_HELPDESK_SAAS_ENABLED');
    expect(connectorManifest.direction).toBe('both');
    expect(connectorManifest.modes).toEqual(['read', 'draft', 'execute']);
    expect(connectorManifest.processes).toEqual(['support-ticket', 'itsm-change', 'sales-lead', 'crm-data-hygiene']);
    expect(connectorManifest.apiVersion).toContain('v2');
    expect(connectorManifest.apiVersion).toContain('jira=3');
  });
  it('klucz idempotencji deterministyczny', () => {
    expect(createKey('zendesk', 'createTicket', 'a|b')).toBe(createKey('zendesk', 'createTicket', 'a|b'));
    expect(createKey('zendesk', 'createTicket', 'a|b')).not.toBe(createKey('zendesk', 'createTicket', 'a|c'));
  });
});

describe('tryby', () => {
  it('draft nie wykonuje zapisow i nie dotyka sieci (szkic)', async () => {
    const t = new Scripted([]);
    const c = new HelpdeskConnector({ backend: zdep(t) });
    const r = await c.createTicket(ticket);
    expect(r).toMatchObject({ status: 'drafted' });
    expect(c.drafts).toHaveLength(1);
    expect(t.calls).toHaveLength(0);
  });
  it('execute bez bramki jest zablokowany', () => {
    expect(() => new HelpdeskConnector({ backend: zdep(new Scripted([])), mode: 'execute' })).toThrow(ModeViolationError);
  });
  it('tryb read nie ma zapisu: create/addComment/notify odmowne', async () => {
    const c = read(zdep(new Scripted([])));
    await expect(c.createTicket(ticket)).rejects.toBeInstanceOf(ModeViolationError);
    await expect(c.addComment({ ticketId: '1', body: 'x' })).rejects.toBeInstanceOf(ModeViolationError);
    await expect(c.notify({ text: 'x' })).rejects.toBeInstanceOf(ModeViolationError);
  });
  it('walidacja: priorytet, status, adres, dlugosc', async () => {
    const c = exec(zdep(new Scripted([])));
    await expect(c.createTicket({ ...ticket, priority: 'medium' as never })).rejects.toThrow('priorytet');
    await expect(c.createTicket({ ...ticket, status: 'done' as never })).rejects.toThrow('status');
    await expect(c.createTicket({ ...ticket, requesterEmail: 'zly' })).rejects.toThrow('zglaszajacego');
    await expect(c.createTicket({ ...ticket, subject: '' })).rejects.toThrow('subject');
  });
});

describe('Zendesk (execute)', () => {
  it('create: POST /api/v2/tickets, external_id=klucz, Bearer/Basic, untrusted', async () => {
    const t = new Scripted([res(201, fx.zendeskCreated)]);
    const a = (await exec(zdep(t)).createTicket(ticket)) as Ticket;
    expect(a.id).toBe('1000000000999');
    expect(a.untrusted).toBe(true);
    expect(t.calls[0]?.path).toBe('/api/v2/tickets');
    expect(t.calls[0]?.method).toBe('POST');
    expect(t.calls[0]?.headers?.authorization).toBe(BASIC);
    // external_id = klucz idempotencji z createKey (link do rekordu, NIE dedup po stronie Zendesk)
    const body = JSON.parse(t.calls[0]?.body ?? '{}') as { ticket: { external_id: string; subject: string } };
    expect(body.ticket.external_id).toBe(createKey('helpdesk-zendesk', 'createTicket', `${ticket.subject}|${ticket.body}`));
    expect(body.ticket.subject).toBe('My printer is on fire!');
  });
  it('list: paginacja, requester_email filtr, per_page=100', async () => {
    const t = new Scripted([res(200, fx.zendeskList)]);
    const evs = await read(zdep(t)).listTickets({ requesterEmail: 'jan@firma.pl' });
    expect(evs).toHaveLength(1);
    expect(evs[0]?.untrusted).toBe(true);
    expect(t.calls[0]?.path).toContain('/api/v2/tickets?');
    expect(t.calls[0]?.path).toContain('requester_email=jan%40firma.pl');
    expect(t.calls[0]?.path).toContain('per_page=100');
  });
  it('429 na create BEZ retry (POST nie jest idempotentny: powtorzenie stworzyloby bilet)', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, {}, { 'retry-after': '7' })]);
    const p = exec(zdep(t)).createTicket(ticket);
    await expect(p).rejects.toMatchObject({ actionable: { code: 'RATE_LIMITED', retry_after_ms: 7000 } });
    expect(t.calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });
  it('5xx z retry, a po wyczerpaniu UNAVAILABLE', async () => {
    const t = new Scripted([res(503, {}), res(503, {}), res(503, {})]);
    const p = read(zdep(t)).listTickets();
    await expect(p).rejects.toMatchObject({ actionable: { code: 'UNAVAILABLE' } });
    expect(t.calls).toHaveLength(3);
  });
  it('4xx mapowane przez mapHttpError, bez retry (POST)', async () => {
    const t = new Scripted([res(422, {})]);
    const p = exec(zdep(t)).createTicket(ticket);
    await expect(p).rejects.toBeInstanceOf(ConnectorApiError);
    expect(t.calls).toHaveLength(1);
  });
});

describe('Freshdesk (execute)', () => {
  it('create: POST /api/v2/tickets, mapowanie status/priority', async () => {
    const t = new Scripted([res(201, fx.freshdeskCreated)]);
    const a = (await exec(fdep(t)).createTicket({ ...ticket, requesterEmail: 'jan@firma.pl' })) as Ticket;
    expect(a.id).toBe('10002');
    expect(a.status).toBe('open');
    expect(t.calls[0]?.path).toBe('/api/v2/tickets');
    expect(JSON.parse(t.calls[0]?.body ?? '{}').email).toBe('jan@firma.pl');
  });
  it('addComment: notes (prywatne) lub reply', async () => {
    const t = new Scripted([res(201, fx.freshdeskComment), res(201, fx.freshdeskComment)]);
    const c = exec(fdep(t));
    await c.addComment({ ticketId: '10001', body: 'notatka', isPrivate: true });
    await c.addComment({ ticketId: '10001', body: 'publicznie' });
    expect(t.calls[0]?.path).toBe('/api/v2/tickets/10001/notes');
    expect(t.calls[1]?.path).toBe('/api/v2/tickets/10001/reply');
  });
  it('list: page i per_page=100', async () => {
    const t = new Scripted([res(200, fx.freshdeskList)]);
    await read(fdep(t)).listTickets();
    expect(t.calls[0]?.path).toContain('/api/v2/tickets?');
    expect(t.calls[0]?.path).toContain('per_page=100');
  });
});

describe('Jira (execute)', () => {
  it('create: POST /rest/api/3/issue z project/issueType/summary', async () => {
    const t = new Scripted([res(201, fx.jiraCreated)]);
    const a = (await exec(jdep(t)).createTicket(ticket)) as Ticket;
    expect(a.id).toBe('ITSM-1');
    expect(a.untrusted).toBe(true);
    expect(t.calls[0]?.path).toBe('/rest/api/3/issue');
    const body = JSON.parse(t.calls[0]?.body ?? '{}');
    expect(body.fields.project.key).toBe('ITSM');
    expect(body.fields.issueType.name).toBe('Change Request');
    expect(body.fields.summary).toBe('My printer is on fire!');
  });
  it('create: projectKey w wejsciu nadpisuje domyslny', async () => {
    const t = new Scripted([res(201, fx.jiraCreated)]);
    await exec(jdep(t)).createTicket({ ...ticket, like: { projectKey: 'CHG', issueType: 'Incident' } });
    const body = JSON.parse(t.calls[0]?.body ?? '{}');
    expect(body.fields.project.key).toBe('CHG');
    expect(body.fields.issueType.name).toBe('Incident');
  });
  it('addComment: POST /issue/{id}/comment z html', async () => {
    const t = new Scripted([res(201, fx.jiraComment)]);
    await exec(jdep(t)).addComment({ ticketId: 'ITSM-1', body: 'komentarz' });
    expect(t.calls[0]?.path).toBe('/rest/api/3/issue/ITSM-1/comment');
    expect(JSON.parse(t.calls[0]?.body ?? '{}').html).toBe('komentarz');
  });
  it('list: JQL i paginacja startAt', async () => {
    const t = new Scripted([res(200, fx.jiraList)]);
    await read(jdep(t)).listTickets();
    expect(t.calls[0]?.path).toContain('/rest/api/3/issue?');
    expect(t.calls[0]?.path).toContain('jql=');
  });
});

describe('Teams (powiadomienie)', () => {
  it('notify: MessageCard na webhook, 200 z "1"', async () => {
    const t = new Scripted([res(200, fx.teamsOk)]);
    const r = await exec(tdep(t)).notify({ text: 'Zgłoszenie otwarte', title: 'Support' });
    expect(r.status).toBe('sent');
    const body = JSON.parse(t.calls[0]?.body ?? '{}');
    expect(body['@type']).toBe('MessageCard');
    expect(body['@context']).toBe('https://schema.org/extensions');
    expect(t.calls[0]?.path).toBe('/flow/incoming/secret/x');
  });
  it('webhookPath poza "/" odrzucony', () => {
    expect(() => new TeamsBackend({ ...deps(new Scripted([])), webhookPath: 'abc' })).toThrow('webhookPath');
  });
  it('w trybie draft: szkic, bez sieci', async () => {
    const t = new Scripted([]);
    const c = new HelpdeskConnector({ backend: tdep(t) });
    const r = await c.notify({ text: 'x' });
    expect(r.status).toBe('drafted');
    expect(t.calls).toHaveLength(0);
  });
});

describe('idempotencja i sekrety', () => {
  it('draft: to samo dwa razy = jeden szkic', async () => {
    const c = new HelpdeskConnector({ backend: zdep(new Scripted([])) });
    const a = await c.createTicket(ticket);
    const b = await c.createTicket({ ...ticket });
    expect(a).toMatchObject({ status: 'drafted' });
    expect((b as { idempotencyKey: string }).idempotencyKey).toBe((a as { idempotencyKey: string }).idempotencyKey);
    expect(c.drafts).toHaveLength(1);
  });
  it('Fake jest idempotentny i czyta listy', async () => {
    const f = new FakeHelpdeskConnector();
    const a = await f.createTicket(ticket);
    expect((await f.createTicket({ ...ticket })).id).toBe(a.id);
    expect(f.tickets.size).toBe(1);
    expect(await f.listTickets({ requesterEmail: 'jan@firma.pl' })).toHaveLength(1);
  });
  it('nagranie nie zawiera tokenu (authorization scrubowane)', async () => {
    const t = new Scripted([res(200, fx.zendeskList)]);
    const rec: RecordedExchange[] = [];
    const c = read(new ZendeskBackend({ ...deps(new RecordingTransport(t, (e) => rec.push(e))), correlationId: () => 'c1' }));
    await c.listTickets();
    expect(JSON.stringify(rec)).not.toContain(BASIC);
    expect(JSON.stringify(rec)).not.toContain('APIKEY');
  });
  it('429 z Retry-After przez withRetry (GET idempotent)', async () => {
    sleeps.length = 0;
    const t = new Scripted([res(429, {}, { 'retry-after': '5' }), res(200, fx.zendeskList)]);
    await read(zdep(t)).listTickets();
    expect(sleeps).toEqual([5000]);
  });
});
