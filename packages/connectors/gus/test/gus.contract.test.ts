import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ReplayTransport } from '@acos/connector-sdk';
import { GusConnector } from '../src/index.js';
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
