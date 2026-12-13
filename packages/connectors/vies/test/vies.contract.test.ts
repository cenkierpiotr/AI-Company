import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ReplayTransport } from '@acos/connector-sdk';
import { ViesConnector, createViesConnector } from '../src/index.js';
import { loadSession } from './helpers.js';

const make = (): ViesConnector => new ViesConnector({ transport: new ReplayTransport(loadSession()), correlationId: () => 'c1' });

describe('vies na nagraniach (bez sieci)', () => {
  it('jest konektorem in/read', () => {
    const c = make();
    expect([c.direction, c.mode]).toEqual(['in', 'read']);
  });

  it('wazny numer UE', async () => {
    expect(await make().check('DE', '811128135')).toEqual({ valid: true, name: 'TESTFIRMA GMBH' });
  });

  it('niewazny numer: valid=false, nazwa "---" znormalizowana do null', async () => {
    expect(await make().check('DE', '000000000')).toEqual({ valid: false, name: null });
  });

  it('MS_UNAVAILABLE to awaria (UNAVAILABLE), nie "niewazny"', async () => {
    const e = await make().check('FR', '12345678901').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });

  it('HTTP 500 to UNAVAILABLE', async () => {
    const e = await make().check('NL', '123456789B01').catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });

  it('wejscie spoza wzorca odrzucone', async () => {
    await expect(make().check('de', '1')).rejects.toThrow(/niepoprawny/);
  });
});

describe('vies: fabryka i limity', () => {
  const stub = (status: number, body: string, headers: Record<string, string> = {}): typeof fetch =>
    (async () => new Response(body, { status, headers })) as unknown as typeof fetch;

  it('fabryka uderza w host ec.europa.eu i parsuje odpowiedz', async () => {
    let url = '';
    const fetchImpl = (async (u: URL) => {
      url = String(u);
      return new Response('{"isValid":true,"name":"X","userError":"VALID"}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await createViesConnector({ fetchImpl }).check('DE', '811128135')).toEqual({ valid: true, name: 'X' });
    expect(url).toBe('https://ec.europa.eu/taxation_customs/vies/rest-api/ms/DE/vat/811128135');
  });

  it('429 z Retry-After to RATE_LIMITED', async () => {
    const e = await createViesConnector({ fetchImpl: stub(429, '', { 'retry-after': '5' }) }).check('DE', '811128135').catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('RATE_LIMITED');
  });

  it('timeout transportu nie przechodzi jako "niewazny"', async () => {
    const fetchImpl = (async () => { throw new Error('x'); }) as unknown as typeof fetch;
    await expect(createViesConnector({ fetchImpl }).check('DE', '811128135')).rejects.toThrow();
  });
});
