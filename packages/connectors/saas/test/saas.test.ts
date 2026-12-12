import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ModeViolationError } from '@acos/connector-sdk';
import { ChatNotifyAdapter, FakeSaasTransport, GenericRestAdapter, SaasValidationError, SheetsAppendAdapter } from '../src/index.js';

const SHEET = 'abcdefghij1234567890';

describe('adaptery SaaS: tryb draft (domyslny)', () => {
  it('chat: zapisuje szkic, nie wola transportu, idempotentnie', async () => {
    const t = new FakeSaasTransport();
    const a = new ChatNotifyAdapter({ transport: t, flavor: 'slack', webhookPath: '/services/T/B/X' });
    expect([a.direction, a.mode]).toEqual(['out', 'draft']);
    const r1 = await a.send({ text: 'Faktura gotowa', channel: '#finanse' });
    const r2 = await a.send({ text: 'Faktura gotowa', channel: '#finanse' });
    expect(r1.status).toBe('drafted');
    expect(r2.idempotencyKey).toBe(r1.idempotencyKey);
    expect(a.drafts).toHaveLength(1);
    expect(t.requests).toHaveLength(0);
  });

  it('execute bez bramki: ModeViolationError przy konstrukcji', () => {
    expect(() => new SheetsAppendAdapter({ transport: new FakeSaasTransport(), mode: 'execute' })).toThrow(ModeViolationError);
  });

  it('tryb read niedozwolony dla out', () => {
    expect(() => new GenericRestAdapter({ transport: new FakeSaasTransport(), mode: 'read', allowedPathPrefixes: ['/a'] })).toThrow(ModeViolationError);
  });
});

describe('adaptery SaaS: walidacja', () => {
  it('chat: wzmianki masowe i dlugi tekst odrzucone; Teams buduje MessageCard', async () => {
    const t = new FakeSaasTransport();
    const slack = new ChatNotifyAdapter({ transport: t, flavor: 'slack', webhookPath: '/x' });
    await expect(slack.send({ text: 'Uwaga <!channel> pilne' })).rejects.toBeInstanceOf(SaasValidationError);
    await expect(slack.send({ text: 'hej @everyone' })).rejects.toBeInstanceOf(SaasValidationError);
    await expect(slack.send({ text: 'x'.repeat(4001) })).rejects.toBeInstanceOf(SaasValidationError);
    const teams = new ChatNotifyAdapter({ transport: t, flavor: 'teams', webhookPath: '/x' });
    await teams.send({ text: 'ok' });
    expect(JSON.parse(teams.drafts[0]!.request.body!)['@type']).toBe('MessageCard');
  });

  it('rest: tylko dozwolone prefiksy, bez traversal, bez schematu, bez DELETE', async () => {
    const a = new GenericRestAdapter({ transport: new FakeSaasTransport(), allowedPathPrefixes: ['/api/v1/tickets'] });
    await expect(a.send({ method: 'POST', path: '/api/v1/tickets', body: { a: 1 } })).resolves.toMatchObject({ status: 'drafted' });
    await expect(a.send({ method: 'POST', path: '/api/v1/tickets/42?x=1', body: {} })).resolves.toMatchObject({ status: 'drafted' });
    for (const path of ['/api/v1/ticketsX', '/api/v1/tickets/../admin', '//evil.com/x', 'https://evil.com/api/v1/tickets', '/admin']) {
      await expect(a.send({ method: 'POST', path, body: {} }), path).rejects.toBeInstanceOf(SaasValidationError);
    }
    await expect(a.send({ method: 'DELETE' as 'POST', path: '/api/v1/tickets', body: {} })).rejects.toBeInstanceOf(SaasValidationError);
  });

  it('rest: pusta lista prefiksow blokuje wszystko', async () => {
    const a = new GenericRestAdapter({ transport: new FakeSaasTransport(), allowedPathPrefixes: [] });
    await expect(a.send({ method: 'POST', path: '/x', body: {} })).rejects.toBeInstanceOf(SaasValidationError);
  });

  it('sheets: ochrona przed formula injection, limity, walidacja id i zakresu', async () => {
    const a = new SheetsAppendAdapter({ transport: new FakeSaasTransport() });
    await a.send({ spreadsheetId: SHEET, range: 'Arkusz1!A:D', values: [['=HYPERLINK("http://x")', '+1', 'ok', 5, null]] });
    const sent = JSON.parse(a.drafts[0]!.request.body!) as { values: unknown[][] };
    expect(sent.values[0]).toEqual(['\'=HYPERLINK("http://x")', "'+1", 'ok', 5, null]);
    expect(a.drafts[0]!.request.path).toContain(`/v4/spreadsheets/${SHEET}/values/Arkusz1!A%3AD:append`);
    await expect(a.send({ spreadsheetId: '../x', range: 'A1', values: [[1]] })).rejects.toBeInstanceOf(SaasValidationError);
    await expect(a.send({ spreadsheetId: SHEET, range: 'A1/../../x', values: [[1]] })).rejects.toBeInstanceOf(SaasValidationError);
    await expect(a.send({ spreadsheetId: SHEET, range: 'A1', values: [] })).rejects.toBeInstanceOf(SaasValidationError);
  });
});

describe('adaptery SaaS: execute z bramka (fake transport, bez sieci)', () => {
  it('wysyla z Authorization i Idempotency-Key; 5xx mapowane na ConnectorApiError', async () => {
    const t = new FakeSaasTransport();
    const a = new GenericRestAdapter({ transport: t, mode: 'execute', gates: { executeAllowed: true }, token: async () => 'tok', allowedPathPrefixes: ['/api'] });
    const r = await a.send({ method: 'POST', path: '/api/x', body: { k: 1 } });
    expect(r).toMatchObject({ status: 'sent', httpStatus: 200 });
    expect(t.requests[0]!.headers).toMatchObject({ authorization: 'Bearer tok', 'idempotency-key': r.idempotencyKey });
    t.script.push(503);
    const e = await a.send({ method: 'POST', path: '/api/y', body: {} }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });
});
