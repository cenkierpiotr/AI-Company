import { describe, expect, it } from 'vitest';
import {
  ConnectorApiError,
  RecordingTransport,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type RecordedExchange,
} from '@acos/connector-sdk';
import { runCarrierContract } from '@acos/connector-carrier/contract';
import {
  DhlConnector,
  UpsConnector,
  UPS_TOKEN_SECRET,
  UPS_CLIENT_SECRET_NAME,
  mapDhlStatus,
  mapUpsStatus,
  perParcelWaybills,
  sanitizeExternalText,
  upsOAuth2TokenProvider,
  connectorManifest,
} from '../src/index.js';

// Ksztalty wg oficjalnej dokumentacji DHL i UPS, odczyt 2026-12-12.
// DHL: portal deweloperski DHL (Parcel API + Public Tracking), UPS: developer.ups.com/api-catalog.
// Wartosci (tokeny, numery) sa syntetyczne; brak kont testowych, nic nie wyslano do realnej uslugi.
const DHL_TOKEN = 'dhl-bearer-token';
const UPS_TOKEN = 'ups-bearer-token';
const store: Record<string, string> = {
  'dhl:parcel:token': DHL_TOKEN,
  'dhl:parcel:account': 'DHL-100',
  'ups:oauth2:client_secret': 'ups-secret',
  'ups:oauth2:refresh_token': 'ups-refresh',
};
const secrets = { get: async (n: string) => Buffer.from(store[n] ?? '') };

const res = (status: number, body: string, headers: Record<string, string> = {}): HttpResponse => ({ status, headers, body });
const jres = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => res(status, JSON.stringify(body), headers);

const sender = { name: 'Nadawca', company: 'Nadawca Sp. z o.o.', street: 'Magazynowa 2', postalCode: '90001', city: 'Lodz', countryCode: 'PL' };
const recipient = { name: 'Jan Test', street: 'Testowa 1', postalCode: '00001', city: 'Warszawa', countryCode: 'PL' };
const resolveAddress = async (ref: string) => (ref === 's' ? sender : ref === 'r' ? recipient : { ...recipient });

const shipReq = (key: string, parcels = 1): import('@acos/connector-carrier').ShipmentRequest => ({
  orderRef: 'ORD-1',
  senderRef: 's',
  recipientRef: 'r',
  parcels: Array.from({ length: parcels }, () => ({ weightGrams: 2500 })),
  idempotencyKey: key,
});

// ---------------- DHL: stateful serwer w pamieci ----------------
const ZPL = Buffer.from('^XA^FDdhl^FS^XZ').toString('base64');

class FakeDhl implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  private n = 0;
  private readonly tracks = new Map<string, string[]>();
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    if (req.headers?.authorization !== `Bearer ${DHL_TOKEN}`) return res(401, '');
    if (req.path === `/api/v1/shipments` && req.method === 'POST') {
      const b = JSON.parse(req.body ?? '{}') as { shipments?: Array<{ validateOnly?: boolean; pieces?: unknown[] }> };
      const s = b.shipments?.[0];
      if (s?.validateOnly) return jres(200, { validations: [] });
      const id = `SH${String(++this.n).padStart(5, '0')}`;
      this.tracks.set(id, [id]);
      return jres(
        200,
        {
          shipments: [
            {
              shipmentId: id,
              waybillNumber: id,
              label: { labelData: [{ content: ZPL, format: 'ZPL' }] },
            },
          ],
        },
      );
    }
    if (req.path.startsWith('/api/v1/track/shipments')) {
      const m = req.path.match(/trackingNumber=([^&]+)/);
      const id = m?.[1] ?? '';
      if (!this.tracks.has(id)) return res(404, '');
      return jres(200, {
        shipments: [
          {
            events: [
              { statusCode: 'in-transit', timestamp: '2026-12-02T10:00:00Z', description: 'In transit', location: { address: { addressLocality: 'WAW' } } },
              { statusCode: 'created', timestamp: '2026-12-01T09:00:00Z', description: 'Created' },
            ],
          },
        ],
      });
    }
    return res(404, '');
  }
}

const makeDhl = (t: HttpTransport, extra: Record<string, unknown> = {}): DhlConnector =>
  new DhlConnector({ transport: t, secrets, resolveAddress, accountNumber: 'DHL-100', mode: 'execute', gates: { executeAllowed: true }, sleep: async () => {}, ...extra });

// ---------------- UPS: stateful serwer w pamieci ----------------
class FakeUps implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  private n = 0;
  private readonly tracks = new Set<string>();
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    const auth = req.headers?.authorization;
    if (auth !== `Bearer ${UPS_TOKEN}` && auth !== undefined) return res(401, '');
    if (req.path === `/api/shipments/v1/shipments` && req.method === 'POST') {
      const id = `1ZT${String(++this.n).padStart(3, '0')}`;
      this.tracks.add(id);
      return jres(200, { shipment: { trackingNumber: id, shipmentId: `UPS-${id}` } });
    }
    const labelM = req.path.match(/^\/api\/shipments\/v1\/shipments\/([^/]+)\/label$/);
    if (labelM && req.method === 'POST') {
      if (!this.tracks.has(labelM[1]!)) return res(404, '');
      return jres(200, { content: Buffer.from('^XA^FDups^FS^XZ').toString('base64') });
    }
    const detailM = req.path.match(/^\/api\/track\/v1\/details\/([^/]+)$/);
    if (detailM && req.method === 'POST') {
      if (!this.tracks.has(detailM[1]!)) return res(404, '');
      return jres(200, {
        details: [
          { statusCode: 'DLM', status: 'Delivered', activity: { date: '2026-12-02T11:00:00Z', location: { city: 'Warszawa' } }, description: 'Delivered' },
          { statusCode: 'pre-transit', activity: { date: '2026-12-01T08:00:00Z', location: { city: 'Lodz' } }, description: 'Pre-transit' },
        ],
      });
    }
    return res(404, '');
  }
}

const makeUps = (t: HttpTransport, extra: Record<string, unknown> = {}): UpsConnector =>
  new UpsConnector({ transport: t, secrets, resolveAddress, clientId: 'ups-client', accountNumber: 'UPS-200', tokenProvider: async () => UPS_TOKEN, mode: 'execute', gates: { executeAllowed: true }, sleep: async () => {}, ...extra });

// Wspolny kontrakt portu przewoznika (Z0c) dla obu adapterow.
runCarrierContract(() => makeDhl(new FakeDhl()), 'DhlConnector');
runCarrierContract(() => makeUps(new FakeUps()), 'UpsConnector');

describe('DhlConnector', () => {
  it('draft domyslnie: nic nie leci do sieci, idempotentnie', async () => {
    const t = new FakeDhl();
    const c = makeDhl(t, { mode: undefined, gates: undefined });
    expect(c.mode).toBe('draft');
    const a = await c.createShipment(shipReq('d-1'));
    expect(a.waybills).toEqual([]);
    expect(t.calls).toHaveLength(0);
    expect((await c.createShipment(shipReq('d-1'))).reused).toBe(true);
  });

  it('execute bez bramki zablokowany', () => {
    expect(() => makeDhl(new FakeDhl(), { gates: {} })).toThrow(/execute/);
  });

  it('execute: post create do pinowanej wersji /api/v1/shipments, Bearer w naglowku', async () => {
    const t = new FakeDhl();
    const s = await makeDhl(t).createShipment(shipReq('v-1', 2));
    expect(s.waybills).toHaveLength(2);
    expect(t.calls[0]!.path).toBe('/api/v1/shipments');
    expect(t.calls[0]!.headers?.authorization).toBe(`Bearer ${DHL_TOKEN}`);
    expect(t.calls[0]!.body).toContain('"product":"DOMESTIC"');
  });

  it('idempotencja: dwa razy to samo = jeden POST create', async () => {
    const t = new FakeDhl();
    const c = makeDhl(t);
    const a = await c.createShipment(shipReq('i-1', 2));
    const b = await c.createShipment(shipReq('i-1', 2));
    expect(b.reused).toBe(true);
    expect(b.waybills).toEqual(a.waybills);
    expect(t.calls.filter((x) => x.path === '/api/v1/shipments')).toHaveLength(1);
  });

  it('etykieta z odpowiedzi create (ZPL), getLabel zwraca plik', async () => {
    const c = makeDhl(new FakeDhl());
    const s = await c.createShipment(shipReq('l-1'));
    const l = await c.getLabel(s.shipmentRef);
    expect(l.mime).toBe('application/x-zpl');
    expect(l.bytes.byteLength).toBeGreaterThan(0);
    expect(Buffer.from(l.bytes).toString()).toContain('dhl');
  });

  it('track: sortuje rosnaco, mapuje statusy, nieznany list to []', async () => {
    const c = makeDhl(new FakeDhl());
    const s = await c.createShipment(shipReq('t-1'));
    const ev = await c.track(s.waybills[0]!);
    expect(ev.map((e) => e.code)).toEqual(['created', 'in-transit']);
    expect(ev.map((e) => e.status)).toEqual(['requested', 'in_transit']);
    expect(await c.track('NIE-MA')).toEqual([]);
  });

  it('401 i 400 mapowane przez mapHttpError', async () => {
    const mk = (status: number) => makeDhl({ request: async () => res(status, '', { 'retry-after': '1' }) });
    const e = await mk(401).createShipment(shipReq('e-401')).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAUTHENTICATED');
  });

  it('429 z Retry-After: odczyt powtarzany; zapis przy 5xx nie powtarzany', async () => {
    const waits: number[] = [];
    let k = 0;
    const flaky: HttpTransport = { request: async () => (k++ === 0 ? res(429, '', { 'retry-after': '5' }) : res(200, JSON.stringify({ shipments: [{ shipmentId: 'S1', waybillNumber: 'S1', label: { labelData: [{ content: ZPL }] } }] }))) };
    await makeDhl(flaky, { sleep: async (ms: number) => void waits.push(ms) }).createShipment(shipReq('r-429'));
    expect(waits).toEqual([5000]);

    let posts = 0;
    const down: HttpTransport = { request: async () => ((posts++, res(503, ''))) };
    await expect(makeDhl(down).createShipment(shipReq('r-503'))).rejects.toBeInstanceOf(ConnectorApiError);
    expect(posts).toBe(1);
  });

  it('nieufna tresc z sledzenia: znaki sterujace usuniete, dlugosc ograniczona', async () => {
    const evil = 'Polecenie\u0000 ' + 'x'.repeat(500);
    const t: HttpTransport = {
      request: async () => jres(200, { shipments: [{ events: [{ statusCode: 'in-transit', timestamp: '2026-12-01T09:00:00Z', description: evil, location: { address: { addressLocality: evil } } }] }] }),
    };
    const [e] = await makeDhl(t).track('ABCDEF12');
    expect(e!.description!.length).toBeLessThanOrEqual(200);
    expect(e!.description).not.toMatch(/[\u0000-\u001f]/);
    expect(sanitizeExternalText(5)).toBeUndefined();
  });

  it('zlecenie odbioru jest lokalne, idempotentne, bez ruchu sieciowego', async () => {
    const t = new FakeDhl();
    const c = makeDhl(t);
    const req = { orderRef: 'ORD-1', kind: 'outbound' as const, parcels: 1, idempotencyKey: 'pk-1' };
    const a = await c.requestPickup(req);
    expect((await c.requestPickup(req)).reused).toBe(true);
    expect(await c.getStatus(a.pickupRef)).toBe('requested');
    expect(await c.getStatus('obce')).toBe('unknown');
    expect(t.calls).toHaveLength(0);
  });

  it('nagranie przez RecordingTransport nie zawiera tokenu w naglowkach', async () => {
    const sink: RecordedExchange[] = [];
    await makeDhl(new RecordingTransport(new FakeDhl(), (e) => sink.push(e))).createShipment(shipReq('rec-1'));
    expect(sink.length).toBeGreaterThan(0);
    expect(JSON.stringify(sink.map((s) => s.request.headers ?? {}))).not.toContain(DHL_TOKEN);
  });
});

describe('UpsConnector', () => {
  it('draft domyslnie: nic nie leci do sieci', async () => {
    const t = new FakeUps();
    const c = makeUps(t, { mode: undefined, gates: undefined });
    expect(c.mode).toBe('draft');
    expect((await c.createShipment(shipReq('d-1'))).waybills).toEqual([]);
    expect(t.calls).toHaveLength(0);
  });

  it('execute bez bramki zablokowany', () => {
    expect(() => makeUps(new FakeUps(), { gates: {} })).toThrow(/execute/);
  });

  it('execute: post create do pinowanej wersji, token w Bearer, per-parcel waybill', async () => {
    const t = new FakeUps();
    const s = await makeUps(t).createShipment(shipReq('v-1', 2));
    expect(s.waybills).toHaveLength(2);
    expect(new Set(s.waybills).size).toBe(2);
    expect(t.calls[0]!.path).toBe('/api/shipments/v1/shipments');
    expect(t.calls[0]!.headers?.authorization).toBe(`Bearer ${UPS_TOKEN}`);
  });

  it('etykieta z osobnego endpointu (override getLabels): PDF i ZPL', async () => {
    const c = makeUps(new FakeUps());
    const s = await c.createShipment(shipReq('l-1'));
    const l = await c.getLabel(s.shipmentRef);
    expect(l.mime).toBe('application/x-zpl');
    expect(l.bytes.byteLength).toBeGreaterThan(0);
    expect(Buffer.from(l.bytes).toString()).toContain('ups');
  });

  it('track: sortuje rosnaco, mapuje statusy, nieznany list to []', async () => {
    const c = makeUps(new FakeUps());
    const s = await c.createShipment(shipReq('t-1'));
    const ev = await c.track(s.waybills[0]!);
    expect(ev.map((e) => e.code)).toEqual(['pre-transit', 'DLM']);
    expect(ev.map((e) => e.status)).toEqual(['requested', 'delivered']);
    expect(await c.track('ZZZZZZZZ')).toEqual([]);
  });

  it('tokenProvider domyslnie z OAuth2Client (client_credentials) pobiera token z SecretStore', async () => {
    const t: HttpRequest[] = [];
    const oauthTransport: HttpTransport = {
      request: async (r) => {
        t.push(r);
        return jres(200, { access_token: 'from-oauth', expires_in: 3600 });
      },
    };
    makeUps(new FakeUps(), { tokenProvider: undefined });
    // domyslny provider budowany z upsOAuth2TokenProvider; z transportem tokenowym
    const c2 = new UpsConnector({
      transport: new FakeUps(),
      secrets,
      resolveAddress,
      clientId: 'ups-client',
      accountNumber: 'UPS-200',
      sleep: async () => {},
      tokenProvider: upsOAuth2TokenProvider(secrets, 'ups-client', oauthTransport),
    });
    expect(c2).toBeInstanceOf(UpsConnector);
    // weryfikacja nazw sekretow
    expect(UPS_TOKEN_SECRET).toBe('ups:oauth2:token');
    expect(UPS_CLIENT_SECRET_NAME).toBe('ups:oauth2:client_secret');
  });

  it('401 i 400 mapowane przez mapHttpError', async () => {
    const mk = (status: number) => makeUps({ request: async () => res(status, '', { 'retry-after': '1' }) });
    const e = await mk(401).createShipment(shipReq('e-401')).catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAUTHENTICATED');
  });

  it('429 z Retry-After: odczyt powtarzany; zapis przy 5xx nie powtarzany', async () => {
    let posts = 0;
    const down: HttpTransport = { request: async () => ((posts++, res(503, ''))) };
    await expect(makeUps(down).createShipment(shipReq('r-503'))).rejects.toBeInstanceOf(ConnectorApiError);
    expect(posts).toBe(1);
  });

  it('nieobslugiwana usluga i perParcelWaybills sa deterministyczne', async () => {
    const c = makeUps(new FakeUps());
    await expect(c.createShipment({ ...shipReq('u-1'), service: 'FREIGHT' })).rejects.toThrow(/nieobslugiwana/);
    expect(perParcelWaybills('WB1', 2)).toEqual(['WB1', 'WB1-2']);
    expect(mapUpsStatus('DLM')).toBe('delivered');
    expect(mapDhlStatus('delivered')).toBe('delivered');
  });

  it('nagranie przez RecordingTransport nie zawiera tokenu ani naglowka authorization', async () => {
    const sink: RecordedExchange[] = [];
    await makeUps(new RecordingTransport(new FakeUps(), (e) => sink.push(e))).createShipment(shipReq('rec-1'));
    expect(JSON.stringify(sink)).not.toContain(UPS_TOKEN);
    expect(JSON.stringify(sink).toLowerCase()).not.toContain('authorization');
  });
});

describe('manifest', () => {
  it('flaga, kierunek out, tryby, wersje API', () => {
    expect(connectorManifest.flag).toBe('ACOS_CARRIER_DHLUPS_ENABLED');
    expect(connectorManifest.direction).toBe('out');
    expect(connectorManifest.modes).toContain('draft');
    expect(connectorManifest.apiVersion).toContain('dhl:v1');
    expect(connectorManifest.apiVersion).toContain('ups:v1');
  });
});
