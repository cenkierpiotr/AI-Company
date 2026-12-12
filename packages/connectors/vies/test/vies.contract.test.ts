import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ReplayTransport } from '@acos/connector-sdk';
import { ViesConnector } from '../src/index.js';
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
