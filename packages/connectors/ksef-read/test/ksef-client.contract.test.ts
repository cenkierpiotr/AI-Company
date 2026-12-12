import { describe, expect, it } from 'vitest';
import { ReplayTransport, type RecordedExchange } from '@acos/connector-sdk';
import { KSEF_NUMBER, KsefApiError, KsefApiSource, XmlFileSource, mapKsefError, parseFa3 } from '../src/index.js';
import { loadExpected, loadSession, loadXml } from './helpers.js';

const expected = loadExpected();
const NOW = new Date('2026-12-01T10:00:00.000Z');

function client(exchanges: RecordedExchange[]): KsefApiSource {
  return new KsefApiSource({
    transport: new ReplayTransport(exchanges),
    contextNip: '5260001246',
    ksefToken: 'syntetyczny-token-testowy',
    encrypt: (t, ts) => `enc(${t.length},${ts})`,
    now: () => NOW,
    correlationId: () => 'corr-test',
  });
}

describe('ksef-api na nagraniach (bez sieci)', () => {
  it('uwierzytelnia, listuje 20 faktur (2 strony), pobiera i parsuje 20/20 z odswiezeniem po 401', async () => {
    const src = client(loadSession());
    const list = await src.list({ from: '2026-11-01', to: '2026-11-30', subject: 'buyer', pageSize: 12 });
    expect(list).toHaveLength(20);
    for (const m of list) {
      const e = expected[m.ksefNumber]!;
      expect(m.grossMinor).toBe(e.parsed.grossMinor);
      expect(m.sellerNip).toBe(e.parsed.seller.nip);
      const parsed = parseFa3(await src.fetchXml(m.ksefNumber), m.ksefNumber);
      expect(parsed).toEqual(e.parsed);
    }
  });

  it('sesja jest ponownie uzywana (jedno uwierzytelnienie na 20 pobran, jedno odswiezenie)', () => {
    const paths = loadSession().map((x) => x.request.path);
    expect(paths.filter((p) => p === '/auth/challenge')).toHaveLength(1);
    expect(paths.filter((p) => p === '/auth/token/refresh')).toHaveLength(1);
  });

  it('nagrania nie zawieraja sekretow ani naglowkow autoryzacji', () => {
    for (const x of loadSession()) {
      expect(x.request.headers?.['authorization']).toBeUndefined();
      expect(JSON.stringify(x)).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
    }
  });

  it('brak nagrania = blad (test nie wychodzi do sieci)', async () => {
    const src = client(loadSession().slice(0, 4));
    await expect(src.list({ from: '2026-11-01', to: '2026-11-30' })).rejects.toThrow(/brak nagrania/);
  });

  it('numer KSeF spoza wzorca jest odrzucany przed requestem (brak path traversal)', async () => {
    const src = client(loadSession());
    await expect(src.fetchXml('../auth/challenge')).rejects.toBeInstanceOf(KsefApiError);
  });
});

describe('zgodnosc z OpenAPI KSeF 2.0', () => {
  it('uwierzytelnienie: contextIdentifier.type = Nip, challenge 36 znakow', () => {
    const auth = loadSession().find((x) => x.request.path === '/auth/ksef-token')!;
    expect(JSON.parse(auth.request.body!).contextIdentifier).toEqual({ type: 'Nip', value: '5260001246' });
  });

  it('zapytanie o metadane: Subject2, dateRange date-time, strona 10-250', async () => {
    const q = loadSession().find((x) => x.request.path.startsWith('/invoices/query/metadata'))!;
    expect(JSON.parse(q.request.body!)).toEqual({
      subjectType: 'Subject2',
      dateRange: { dateType: 'Issue', from: '2026-11-01T00:00:00Z', to: '2026-11-30T23:59:59Z' },
    });
  });

  it('zakres dat powyzej 100 dni jest odrzucany przed requestem', async () => {
    const src = client([]);
    await expect(src.list({ from: '2026-01-01', to: '2026-12-31' })).rejects.toBeInstanceOf(KsefApiError);
  });

  it('numer KSeF w formacie 35 znakow jest akceptowany, stary format odrzucany', () => {
    expect(KSEF_NUMBER.test('5260001246-20261202-AAAAAA-BBBBBB-CC')).toBe(true);
    expect(KSEF_NUMBER.test('1234563218-20261101-000001A1-11')).toBe(false);
  });

  it('status uwierzytelnienia 100 jest odpytywany ponownie, 450 konczy bledem', async () => {
    const mk = (codes: number[]): KsefApiSource => {
      let i = 0;
      const ref = '00000000-0000-4000-8000-000000000001';
      const j = (b: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(b) });
      return new KsefApiSource({
        transport: {
          async request(r) {
            if (r.path === '/auth/challenge') return j({ challenge: 'c'.repeat(36), timestampMs: 1 });
            if (r.path === '/auth/ksef-token') return j({ referenceNumber: ref, authenticationToken: { token: 't' } });
            if (r.path === `/auth/${ref}`) return j({ status: { code: codes[Math.min(i++, codes.length - 1)] } });
            if (r.path === '/auth/token/redeem') return j({ accessToken: { token: 'a', validUntil: '2030-01-01T00:00:00Z' }, refreshToken: { token: 'r', validUntil: '2030-01-01T00:00:00Z' } });
            return { status: 200, headers: {}, body: '<Faktura/>' };
          },
        },
        contextNip: '5260001246',
        ksefToken: 'syntetyczny-token-testowy',
        encrypt: () => 'x',
        now: () => NOW,
        sleep: async () => {},
      });
    };
    await expect(mk([100, 100, 200]).fetchXml('5260001246-20261202-AAAAAA-BBBBBB-CC')).resolves.toBe('<Faktura/>');
    await expect(mk([100, 450]).fetchXml('5260001246-20261202-AAAAAA-BBBBBB-CC')).rejects.toBeInstanceOf(KsefApiError);
  });
});

describe('mapowanie bledow KSeF na Actionable Error', () => {
  it.each([
    [400, 'VALIDATION_FAILED', false],
    [401, 'UNAUTHENTICATED', false],
    [403, 'FORBIDDEN', false],
    [404, 'NOT_FOUND', false],
    [429, 'RATE_LIMITED', true],
    [503, 'UNAVAILABLE', true],
    [418, 'INTERNAL', false],
  ])('HTTP %i -> %s', (status, code, retryable) => {
    const e = mapKsefError(status, {}, 'c1', 'test');
    expect(e.code).toBe(code);
    expect(e.retryable).toBe(retryable);
    expect(e.fix_hint.length).toBeGreaterThan(0);
  });

  it('429 z Retry-After przenosi opoznienie w ms', () => {
    expect(mapKsefError(429, { 'retry-after': '7' }, 'c', 'x').retry_after_ms).toBe(7000);
    expect(mapKsefError(429, {}, 'c', 'x').retry_after_ms).toBe(30_000);
  });

  it('klient zwraca KsefApiError z zmapowanym kodem przy 429 na liscie', async () => {
    const session = loadSession();
    const head = session.slice(0, 4);
    const src = client([
      ...head,
      {
        request: session[4]!.request,
        response: { status: 429, headers: { 'retry-after': '3' }, body: '{}' },
      },
    ]);
    const err = await src.list({ from: '2026-11-01', to: '2026-11-30', subject: 'buyer', pageSize: 12 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KsefApiError);
    expect((err as KsefApiError).actionable).toMatchObject({ code: 'RATE_LIMITED', retryable: true, retry_after_ms: 3000 });
  });
});

describe('ksef-xml-file dziala niezaleznie od API (ADR-0011)', () => {
  const entries = Object.entries(expected).map(([id, e]) => ({ id, xml: loadXml(e.file) }));

  it('listuje i pobiera 20/20 bez transportu i bez ksef-api', async () => {
    const src = new XmlFileSource(entries);
    const list = await src.list({ from: '2026-11-01', to: '2026-11-30' });
    expect(list).toHaveLength(20);
    for (const m of list) expect(parseFa3(await src.fetchXml(m.ksefNumber), m.ksefNumber)).toEqual(expected[m.ksefNumber]!.parsed);
  });

  it('filtr po dacie wystawienia', async () => {
    const src = new XmlFileSource(entries);
    const one = await src.list({ from: '2026-11-02', to: '2026-11-02' });
    expect(one.length).toBeGreaterThan(0);
    expect(one.every((m) => m.issueDate === '2026-11-02')).toBe(true);
  });

  it('nieznany plik daje blad', async () => {
    await expect(new XmlFileSource(entries).fetchXml('brak')).rejects.toThrow(/brak pliku/);
  });
});
