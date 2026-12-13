// Fixture'y z dokumentacji (niezweryfikowane na zywo):
// - Berlin Group NextGenPSD2 XS2A Implementation Guidelines 1.3.x, https://www.berlin-group.org/nextgenpsd2-downloads (odczyt 2026-12-12):
//   odpowiedz 201 {"transactionStatus":"RCVD","paymentId":"1234-wertiq-983","_links":{"scaRedirect":{"href":...}}}
// - PolishAPI 3.0, https://docs.polishapi.org/ver3.0/PolishAPI-ver3_0.yaml (odczyt 2026-12-12): authorize -> aspspRedirectUri,
//   token -> access_token, payments/domestic -> paymentId + generalStatus.
import { describe, expect, it } from 'vitest';
import { ConnectorApiError, ModeViolationError, type HttpRequest, type HttpResponse, type HttpTransport } from '@acos/connector-sdk';
import {
  BerlinGroupPisProtocol,
  Psd2PaymentConnector,
  PolishApiPisProtocol,
  connectorManifest,
  isValidIban,
  mapBerlinGroupStatus,
  mapPolishApiStatus,
  requestIdFromKey,
  type PaymentInitiationRequest,
  type RequestSigner,
} from '../src/index.js';

const DAY = { now: () => new Date('2026-12-01T10:00:00Z') };
const NIGHT = { now: () => new Date('2026-12-01T20:00:00Z') };
const DEBTOR = 'PL61109010140000071219812874';
const CREDITOR = 'DE89370400440532013000';

const req = (over: Partial<PaymentInitiationRequest> = {}): PaymentInitiationRequest => ({
  draftId: 'd1',
  decisionRef: 'DEC-2026-0001',
  approval: { zone: 'critical', approvedBy: 'u-1' },
  idempotencyKey: 'idem-key-0001',
  debtorIban: DEBTOR,
  creditorIban: CREDITOR,
  creditorName: 'Odbiorca Sp. z o.o.',
  amountMinor: 12345n,
  currency: 'EUR',
  title: 'Faktura 1/2026',
  endToEndId: 'E2E-1',
  ...over,
});

const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({ status, headers, body: JSON.stringify(body) });

class Script implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly responses: HttpResponse[]) {}
  async request(r: HttpRequest): Promise<HttpResponse> {
    this.calls.push(r);
    const n = this.responses.shift();
    if (!n) throw new Error('brak odpowiedzi w skrypcie');
    return n;
  }
}

const BG_OK = { transactionStatus: 'RCVD', paymentId: '1234-wertiq-983', _links: { scaRedirect: { href: 'https://bank.example/sca/1234' } } };
const bgOpts = { redirectUri: 'https://acos.example/ok', nokRedirectUri: 'https://acos.example/nok' };
const sleeps: number[] = [];
const sleep = async (ms: number): Promise<void> => void sleeps.push(ms);

const bg = (t: HttpTransport, secrets?: { get(n: string): Promise<string | null> }) =>
  new BerlinGroupPisProtocol({ transport: t, sleep, ...(secrets ? { secrets } : {}) }, bgOpts);
const gated = (p: BerlinGroupPisProtocol | PolishApiPisProtocol, clock = DAY) => new Psd2PaymentConnector(p, { executeAllowed: true }, clock);

describe('IBAN', () => {
  it('mod97 i NRB', () => {
    expect(isValidIban(DEBTOR)).toBe(true);
    expect(isValidIban('61109010140000071219812874')).toBe(true);
    expect(isValidIban(CREDITOR)).toBe(true);
    expect(isValidIban('PL61109010140000071219812875')).toBe(false);
  });
});

describe('bramki Psd2PaymentConnector', () => {
  it('execute bez bramki jest zablokowany', () => {
    expect(() => new Psd2PaymentConnector(bg(new Script([])), {}, DAY)).toThrow(ModeViolationError);
  });
  it('brak decisionRef lub akceptacji = FORBIDDEN, bez wywolania banku', async () => {
    const t = new Script([]);
    const c = gated(bg(t));
    await expect(c.initiate(req({ decisionRef: '' }))).rejects.toMatchObject({ actionable: { code: 'FORBIDDEN' } });
    await expect(c.initiate(req({ approval: { zone: 'critical', approvedBy: '' } }))).rejects.toMatchObject({ actionable: { code: 'FORBIDDEN' } });
    expect(t.calls).toHaveLength(0);
  });
  it('cisza nocna 19:00-06:55: bank nie jest wolany', async () => {
    const t = new Script([]);
    await expect(gated(bg(t), NIGHT).initiate(req())).rejects.toMatchObject({ actionable: { code: 'UNAVAILABLE' } });
    expect(t.calls).toHaveLength(0);
  });
  it('manifest: out/execute, flaga istniejaca', () => {
    expect(connectorManifest).toMatchObject({ key: 'bank-exec', direction: 'out', flag: 'ACOS_BANK_EXEC_ENABLED', modes: ['execute'] });
  });
});

describe('Berlin Group PIS', () => {
  it('sukces: authorizationUrl, naglowki wersji i redirect, X-Request-ID z klucza', async () => {
    const t = new Script([json(201, BG_OK)]);
    const r = await gated(bg(t)).initiate(req());
    expect(r).toEqual({ providerRef: '1234-wertiq-983', status: 'awaiting_authorization', authorizationUrl: 'https://bank.example/sca/1234', reused: false });
    const call = t.calls[0]!;
    expect(call.path).toBe('/v1/payments/sepa-credit-transfers');
    expect(call.headers?.['x-request-id']).toBe(requestIdFromKey('idem-key-0001'));
    expect(call.headers?.['tpp-redirect-uri']).toBe('https://acos.example/ok');
    expect(JSON.parse(call.body!).instructedAmount).toEqual({ currency: 'EUR', amount: '123.45' });
  });
  it('idempotencja: dwa razy to samo = jeden skutek (jedno wywolanie banku)', async () => {
    const t = new Script([json(201, BG_OK)]);
    const c = gated(bg(t));
    const a = await c.initiate(req());
    const b = await c.initiate(req());
    expect(a.reused).toBe(false);
    expect(b).toMatchObject({ providerRef: a.providerRef, reused: true });
    expect(t.calls).toHaveLength(1);
  });
  it('idempotencja przy rownoleglych wywolaniach', async () => {
    const t = new Script([json(201, BG_OK)]);
    const c = gated(bg(t));
    const [a, b] = await Promise.all([c.initiate(req()), c.initiate(req())]);
    expect([a.reused, b.reused].sort()).toEqual([false, true]);
    expect(t.calls).toHaveLength(1);
  });
  it('4xx mapowane przez mapHttpError', async () => {
    const e = await gated(bg(new Script([json(400, {})]))).initiate(req()).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('VALIDATION_FAILED');
    const e401 = await gated(bg(new Script([json(401, {})]))).initiate(req()).catch((x: unknown) => x);
    expect((e401 as ConnectorApiError).actionable.code).toBe('UNAUTHENTICATED');
  });
  it('429 z Retry-After: ponowienie po czekaniu, potem sukces', async () => {
    sleeps.length = 0;
    const t = new Script([json(429, {}, { 'retry-after': '2' }), json(201, BG_OK)]);
    const r = await gated(bg(t)).initiate(req());
    expect(r.providerRef).toBe('1234-wertiq-983');
    expect(sleeps).toEqual([2000]);
    expect(t.calls).toHaveLength(2);
  });
  it('5xx przy POST nie jest powtarzane (ryzyko dubletu), blad UNAVAILABLE', async () => {
    const t = new Script([json(503, {}), json(201, BG_OK)]);
    const e = await gated(bg(t)).initiate(req()).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
    expect(t.calls).toHaveLength(1);
  });
  it('status: 5xx z retry, potem ACSC = executed', async () => {
    sleeps.length = 0;
    const t = new Script([json(201, BG_OK), json(500, {}), json(200, { transactionStatus: 'ACSC' })]);
    const c = gated(bg(t));
    const first = await c.initiate(req());
    const s = await c.status(first.providerRef);
    expect(s).toEqual({ providerRef: '1234-wertiq-983', status: 'executed', providerStatus: 'ACSC' });
    expect(t.calls[2]!.path).toBe('/v1/payments/sepa-credit-transfers/1234-wertiq-983/status');
  });
  it('mapowanie statusow ISO 20022', () => {
    expect(mapBerlinGroupStatus('RCVD', false)).toBe('pending');
    expect(mapBerlinGroupStatus('RJCT', false)).toBe('rejected');
    expect(mapBerlinGroupStatus('CANC', false)).toBe('cancelled');
    expect(mapBerlinGroupStatus('ACTC', false)).toBe('pending');
  });
  it('niepoprawny IBAN i brak produktu dla PLN: VALIDATION_FAILED bez wywolania', async () => {
    const t = new Script([]);
    const c = gated(bg(t));
    await expect(c.initiate(req({ creditorIban: 'PL00000000000000000000000000' }))).rejects.toMatchObject({ actionable: { code: 'VALIDATION_FAILED' } });
    await expect(c.initiate(req({ currency: 'PLN', idempotencyKey: 'idem-key-0002' }))).rejects.toMatchObject({ actionable: { code: 'VALIDATION_FAILED' } });
    expect(t.calls).toHaveLength(0);
  });
  it('sekrety: token tylko z SecretStore, nie trafia do body', async () => {
    const t = new Script([json(201, BG_OK)]);
    await gated(bg(t, { get: async () => 'tajny-token' })).initiate(req());
    expect(t.calls[0]!.headers?.['authorization']).toBe('Bearer tajny-token');
    expect(t.calls[0]!.body).not.toContain('tajny-token');
  });
});

describe('PolishAPI PIS', () => {
  const signer: RequestSigner = { sign: async () => ({ 'x-jws-signature': 'hdr..sig' }) };
  const pa = (t: HttpTransport, s: RequestSigner | null = signer) =>
    new PolishApiPisProtocol({ transport: t, ...(s !== null ? { signer: s } : {}), sleep, now: DAY.now }, { clientId: 'cid', tppId: 'tpp-1', redirectUri: 'https://acos.example/cb' });

  it('flow: authorize -> redirect, po SCA token + payments/domestic', async () => {
    const t = new Script([
      json(200, { aspspRedirectUri: 'https://bank.example/auth?x=1' }),
      json(200, { access_token: 'tok', token_type: 'Bearer' }),
      json(200, { paymentId: 'PAY-9', generalStatus: 'submitted' }),
    ]);
    const c = gated(pa(t));
    const init = await c.initiate(req({ currency: 'PLN', creditorIban: DEBTOR }));
    expect(init).toMatchObject({ status: 'awaiting_authorization', authorizationUrl: 'https://bank.example/auth?x=1', reused: false });
    expect(t.calls[0]!.path).toBe('/v3_0.1/auth/v3_0.1/authorize');
    expect(t.calls[0]!.headers?.['x-jws-signature']).toBe('hdr..sig');
    const done = await c.complete(init.providerRef, 'code-1');
    expect(done).toMatchObject({ providerRef: 'PAY-9', status: 'pending' });
    expect(t.calls[2]!.path).toBe('/v3_0.1/payments/v3_0.1/domestic');
    expect(t.calls[2]!.headers?.['authorization']).toBe('Bearer tok');
    expect(JSON.parse(t.calls[2]!.body!).requestHeader.tppId).toBe('tpp-1');
  });
  it('idempotencja initiate', async () => {
    const t = new Script([json(200, { aspspRedirectUri: 'https://bank.example/auth' })]);
    const c = gated(pa(t));
    await c.initiate(req());
    expect((await c.initiate(req())).reused).toBe(true);
    expect(t.calls).toHaveLength(1);
  });
  it('bez podpisu JWS: blad, brak wywolania', async () => {
    const t = new Script([]);
    await expect(gated(pa(t, null)).initiate(req())).rejects.toMatchObject({ actionable: { code: 'VALIDATION_FAILED' } });
    expect(t.calls).toHaveLength(0);
  });
  it('403 i 429 z Retry-After', async () => {
    sleeps.length = 0;
    const t = new Script([json(429, {}, { 'retry-after': '1' }), json(403, {})]);
    const e = await gated(pa(t)).initiate(req()).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('FORBIDDEN');
    expect(sleeps).toEqual([1000]);
  });
  it('status bez tokenu w SecretStore: UNAUTHENTICATED', async () => {
    await expect(gated(pa(new Script([]))).status('PAY-9')).rejects.toMatchObject({ actionable: { code: 'UNAUTHENTICATED' } });
  });
  it('mapowanie generalStatus', () => {
    expect(mapPolishApiStatus('done')).toBe('executed');
    expect(mapPolishApiStatus('rejected')).toBe('rejected');
    expect(mapPolishApiStatus('scheduled')).toBe('pending');
  });
});
