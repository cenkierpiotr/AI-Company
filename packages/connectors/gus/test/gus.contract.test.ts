import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ReplayTransport } from '@acos/connector-sdk';
import { GusConnector, createGusConnector } from '../src/index.js';
import { loadSession } from './helpers.js';

const make = (key = 'klucz-testowy'): GusConnector =>
  new GusConnector({ transport: new ReplayTransport(loadSession()), apiKey: async () => key, correlationId: () => 'c1' });

describe('gus na nagraniach (bez sieci)', () => {
  it('jest konektorem in/read', () => {
    const c = make();
    expect([c.direction, c.mode]).toEqual(['in', 'read']);
  });

  it('loguje raz i zwraca nazwe, REGON i status aktywny', async () => {
    const c = make();
    expect(await c.byNip('5260001246')).toEqual({ name: 'TESTOWA SPOLKA SP. Z O.O.', status: 'active', regon: '140000001' });
    expect((await c.byNip('5260001247'))?.status).toBe('inactive');
  });

  it('nieznany NIP daje null', async () => {
    expect(await make().byNip('1111111111')).toBeNull();
  });

  it('HTTP 503 to UNAVAILABLE', async () => {
    const e = await make().byNip('5260001248').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });

  it('klucz API nigdy nie trafia do nagran poza sama wymiana logowania', () => {
    const s = JSON.stringify(loadSession().slice(1));
    expect(s).not.toContain('klucz-testowy');
  });

  it('niepoprawny NIP odrzucony przed requestem', async () => {
    await expect(make().byNip('12')).rejects.toThrow(/NIP/);
  });
});

describe('gus: koperta SOAP i fabryka', () => {
  it('wysyla koperte SOAP 1.2 z WS-Addressing i naglowkiem sid po zalogowaniu', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body) });
      const body = calls.length === 1 ? '<ZalogujResult>sid-1</ZalogujResult>' : '<DaneSzukajPodmiotyResult/>';
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const c = createGusConnector({ ACOS_GUS_API_KEY: 'k&<' , ACOS_GUS_ENV: 'test' }, { fetchImpl });
    expect(await c.byNip('5260001246')).toBeNull();
    expect(calls[0]!.url).toBe('https://wyszukiwarkaregontest.stat.gov.pl/wsBIR/UslugaBIRzewnPubl.svc');
    expect(calls[0]!.body).toContain('<soap:Envelope');
    expect(calls[0]!.body).toContain('wsa:Action');
    expect(calls[0]!.body).toContain('k&amp;&lt;');
    expect(calls[0]!.headers.sid).toBeUndefined();
    expect(calls[1]!.headers.sid).toBe('sid-1');
  });

  it('brak klucza API to blad, nie zapytanie', async () => {
    await expect(createGusConnector({}, { fetchImpl: (async () => new Response('')) as unknown as typeof fetch }).byNip('5260001246')).rejects.toThrow(/ACOS_GUS_API_KEY/);
  });

  it('ponowne logowanie po wygasnieciu sesji (raz)', async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      const bodies = ['<ZalogujResult>s1</ZalogujResult>', 'Sesja wygasla', '<ZalogujResult>s2</ZalogujResult>', '<DaneSzukajPodmiotyResult>&lt;root&gt;&lt;dane&gt;&lt;Nazwa&gt;X&lt;/Nazwa&gt;&lt;/dane&gt;&lt;/root&gt;</DaneSzukajPodmiotyResult>'];
      return new Response(bodies[n - 1], { status: 200 });
    }) as unknown as typeof fetch;
    const r = await createGusConnector({ ACOS_GUS_API_KEY: 'k' }, { fetchImpl }).byNip('5260001246');
    expect(r?.name).toBe('X');
  });

  it('429 z Retry-After to RATE_LIMITED', async () => {
    const fetchImpl = (async () => new Response('', { status: 429, headers: { 'retry-after': '3' } })) as unknown as typeof fetch;
    const e = await createGusConnector({ ACOS_GUS_API_KEY: 'k' }, { fetchImpl }).byNip('5260001246').catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('RATE_LIMITED');
  });
});
