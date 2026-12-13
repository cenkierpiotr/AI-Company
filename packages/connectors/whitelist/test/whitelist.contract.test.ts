import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ReplayTransport } from '@acos/connector-sdk';
import { WhitelistConnector, createWhitelistConnector } from '../src/index.js';
import { loadSession } from './helpers.js';

const make = (): WhitelistConnector =>
  new WhitelistConnector({ transport: new ReplayTransport(loadSession()), correlationId: () => 'c1' });

describe('whitelist na nagraniach (bez sieci)', () => {
  it('jest konektorem in/read', () => {
    const c = make();
    expect([c.direction, c.mode]).toEqual(['in', 'read']);
  });

  it('rachunek na liscie: true, spoza listy: false', async () => {
    const c = make();
    expect(await c.checkAccount('5260001246', 'PL61 1090 1014 0000 0712 1981 2874', '2026-12-10')).toBe(true);
    expect(await c.checkAccount('5260001246', '11114020040000300201355387', '2026-12-10')).toBe(false);
  });

  it('search zwraca podmiot lub null', async () => {
    const c = make();
    const s = await c.search('5260001246', '2026-12-10');
    expect(s?.statusVat).toBe('Czynny');
    expect(s?.accountNumbers).toContain('61109010140000071219812874');
    expect(await c.search('1111111111', '2026-12-10')).toBeNull();
  });

  it('429 daje RATE_LIMITED z retry_after, 503 UNAVAILABLE, zly schemat nie jest cicho "ok"', async () => {
    const c = make();
    const acc = '61109010140000071219812874';
    const e1 = await c.checkAccount('5260001246', acc, '2026-12-11').catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(ConnectorApiError);
    expect((e1 as ConnectorApiError).actionable.code).toBe('RATE_LIMITED');
    expect((e1 as ConnectorApiError).actionable.retry_after_ms).toBe(7000);
    const e2 = await c.checkAccount('5260001246', acc, '2026-12-12').catch((e: unknown) => e);
    expect((e2 as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
    const e3 = await c.checkAccount('5260001246', acc, '2026-12-13').catch((e: unknown) => e);
    expect(e3).toBeInstanceOf(ConnectorApiError);
  });

  it('niepoprawne wejscie odrzucone przed requestem (brak path injection)', async () => {
    const c = make();
    await expect(c.checkAccount('../x', '61109010140000071219812874', '2026-12-10')).rejects.toThrow(/NIP/);
    await expect(c.checkAccount('5260001246', '123', '2026-12-10')).rejects.toThrow(/rachunku/);
  });

  it('brak nagrania = blad', async () => {
    await expect(make().search('5260001246', '2030-01-01')).rejects.toThrow(/brak nagrania/);
  });
});

describe('whitelist: fabryka i limity', () => {
  it('fabryka uderza w wl-api.mf.gov.pl', async () => {
    let url = '';
    const fetchImpl = (async (u: URL) => {
      url = String(u);
      return new Response('{"result":{"accountAssigned":"TAK"}}', { status: 200 });
    }) as unknown as typeof fetch;
    expect(await createWhitelistConnector({ fetchImpl }).checkAccount('5260001246', '61109010140000071219812874', '2026-12-10')).toBe(true);
    expect(url).toBe('https://wl-api.mf.gov.pl/api/check/nip/5260001246/bank-account/61109010140000071219812874?date=2026-12-10');
  });

  it('429 to RATE_LIMITED, 5xx to UNAVAILABLE', async () => {
    const mk = (s: number) => createWhitelistConnector({ fetchImpl: (async () => new Response('', { status: s, headers: { 'retry-after': '2' } })) as unknown as typeof fetch });
    const e1 = await mk(429).search('5260001246', '2026-12-10').catch((x: unknown) => x);
    const e2 = await mk(503).search('5260001246', '2026-12-10').catch((x: unknown) => x);
    expect((e1 as ConnectorApiError).actionable.code).toBe('RATE_LIMITED');
    expect((e2 as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });
});
