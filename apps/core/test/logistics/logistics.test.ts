import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import Fastify from 'fastify';
import { FakeClock } from '@acos/testing';
import { FakeCarrierConnector, pickupIdempotencyKey, type CarrierPort } from '@acos/connector-carrier';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { LOGISTICS_AGENT_ID, LogisticsService } from '../../src/logistics/service.js';
import { InMemoryLogisticsStore, PgLogisticsStore } from '../../src/logistics/store.js';
import { registerLogisticsRoutes, type LogisticsIdentity } from '../../src/logistics/routes.js';
import { createLogistics, isLogisticsEnabled } from '../../src/logistics/wire.js';
import { DAMAGE_INBOX_TYPE, LogisticsError, PICKUP_INTENT_TYPE, RETURN_PICKUP_INTENT_TYPE, type Actor } from '../../src/logistics/types.js';
import { RecordingAudit } from '../p2p/helpers.js';

const T0 = Date.parse('2026-12-07T09:00:00Z');
const HUMAN: Actor = { kind: 'human', id: '11111111-1111-4111-8111-111111111111' };
const AGENT: Actor = { kind: 'agent', id: LOGISTICS_AGENT_ID };

function setup(carrier?: CarrierPort) {
  const clock = new FakeClock(new Date(T0));
  const store = new InMemoryLogisticsStore();
  const audit = new RecordingAudit();
  const inbox = new FakeInboxSink();
  const fake = new FakeCarrierConnector();
  const svc = new LogisticsService({ store, clock, audit, inbox, carrier: carrier ?? fake });
  return { clock, store, audit, inbox, fake, svc };
}

async function draftShipment(s: ReturnType<typeof setup>, orderRef = 'ORD-1') {
  await s.svc.receiveStock(HUMAN, 'LUM-KRZESLO', 10);
  await s.svc.reserve(AGENT, 'LUM-KRZESLO', 2, orderRef);
  return (await s.svc.createShipment(AGENT, orderRef, [{ sku: 'LUM-KRZESLO', qty: 2 }])).shipment;
}

const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    if (e instanceof LogisticsError) return e.code;
    throw e;
  }
  return 'OK';
};

describe('magazyn i rezerwacje', () => {
  it('przyjecie i odczyt stanu, available = onHand - reserved', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    await s.svc.reserve(AGENT, 'LUM-STOL', 3, 'ORD-9');
    expect(await s.svc.stockLevel('LUM-STOL')).toEqual({ sku: 'LUM-STOL', onHand: 5, reserved: 3, available: 2 });
  });

  it('NEGATYWNY: rezerwacja ponad stan jest odrzucona, stan sie nie zmienia', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    expect(await code(s.svc.reserve(AGENT, 'LUM-STOL', 6, 'ORD-1'))).toBe('INSUFFICIENT_STOCK');
    expect((await s.svc.stockLevel('LUM-STOL')).reserved).toBe(0);
    expect(await code(s.svc.reserve(AGENT, 'NIE-MA', 1, 'ORD-1'))).toBe('INSUFFICIENT_STOCK');
  });

  it('NEGATYWNY: dwa zamowienia nie zarezerwuja lacznie wiecej niz stan', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    await s.svc.reserve(AGENT, 'LUM-STOL', 3, 'ORD-A');
    expect(await code(s.svc.reserve(AGENT, 'LUM-STOL', 3, 'ORD-B'))).toBe('INSUFFICIENT_STOCK');
    expect((await s.svc.stockLevel('LUM-STOL')).available).toBe(2);
  });

  it('IDEMPOTENCJA: ta sama rezerwacja dwa razy zajmuje stan raz', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    const a = await s.svc.reserve(AGENT, 'LUM-STOL', 2, 'ORD-1');
    const b = await s.svc.reserve(AGENT, 'LUM-STOL', 2, 'ORD-1');
    expect(a).toEqual({ outcome: 'reserved', created: true });
    expect(b).toEqual({ outcome: 'existing', created: false });
    expect((await s.svc.stockLevel('LUM-STOL')).reserved).toBe(2);
    expect(s.audit.entries.filter((e) => e.action === 'logistics.stock.reserved')).toHaveLength(1);
  });

  it('powtorka tego samego zamowienia z inna iloscia = CONFLICT', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    await s.svc.reserve(AGENT, 'LUM-STOL', 2, 'ORD-1');
    expect(await code(s.svc.reserve(AGENT, 'LUM-STOL', 3, 'ORD-1'))).toBe('CONFLICT');
  });

  it('wspolbiezne rezerwacje: lacznie nie wiecej niz stan', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-STOL', 5);
    const rs = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => s.svc.reserve(AGENT, 'LUM-STOL', 1, `ORD-${i}`)));
    expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    expect((await s.svc.stockLevel('LUM-STOL')).reserved).toBe(5);
  });

  it('walidacja wejscia: SKU, ilosc, referencja; agent nie ksieguje przyjecia', async () => {
    const s = setup();
    expect(await code(s.svc.receiveStock(HUMAN, 'zly sku!', 1))).toBe('INVALID');
    expect(await code(s.svc.receiveStock(HUMAN, 'LUM-A', 0))).toBe('INVALID');
    expect(await code(s.svc.receiveStock(HUMAN, 'LUM-A', 1.5))).toBe('INVALID');
    expect(await code(s.svc.reserve(AGENT, 'LUM-A', 1, 'zla ref'))).toBe('INVALID');
    expect(await code(s.svc.receiveStock(AGENT, 'LUM-A', 1))).toBe('FORBIDDEN');
    expect(await code(s.svc.stockLevel('NIE-MA'))).toBe('NOT_FOUND');
  });
});

describe('przesylka: szkic i zatwierdzenie', () => {
  it('szkic nie wola przewoznika, tworzy pozycje inboxu', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    expect(sh.status).toBe('draft');
    expect(s.fake.pickups.size).toBe(0);
    expect(s.inbox.items.map((i) => i.type)).toEqual([PICKUP_INTENT_TYPE]);
  });

  it('NEGATYWNY: przesylka bez rezerwacji lub z inna iloscia jest odrzucona', async () => {
    const s = setup();
    await s.svc.receiveStock(HUMAN, 'LUM-KRZESLO', 10);
    expect(await code(s.svc.createShipment(AGENT, 'ORD-1', [{ sku: 'LUM-KRZESLO', qty: 2 }]))).toBe('NO_RESERVATION');
    await s.svc.reserve(AGENT, 'LUM-KRZESLO', 2, 'ORD-1');
    expect(await code(s.svc.createShipment(AGENT, 'ORD-1', [{ sku: 'LUM-KRZESLO', qty: 3 }]))).toBe('NO_RESERVATION');
    expect(await code(s.svc.createShipment(AGENT, 'ORD-1', []))).toBe('INVALID');
  });

  it('IDEMPOTENCJA: drugi szkic dla tego samego zamowienia zwraca ten sam, jedna pozycja inboxu', async () => {
    const s = setup();
    const a = await draftShipment(s);
    const b = await s.svc.createShipment(AGENT, 'ORD-1', [{ sku: 'LUM-KRZESLO', qty: 2 }]);
    expect(b.created).toBe(false);
    expect(b.shipment.id).toBe(a.id);
    expect(s.inbox.items).toHaveLength(1);
  });

  it('NEGATYWNY: agent nie zatwierdza, przewoznik nie jest wolany', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    expect(await code(s.svc.approveShipment(AGENT, sh.id))).toBe('FORBIDDEN');
    expect(await code(s.svc.approveShipment({ kind: 'system', id: 'cron' }, sh.id))).toBe('FORBIDDEN');
    expect(s.fake.pickups.size).toBe(0);
    expect((await s.svc.getShipment(sh.id)).status).toBe('draft');
  });

  it('czlowiek zatwierdza: przewoznik wolany raz z kluczem idempotencji, status approved', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    const done = await s.svc.approveShipment(HUMAN, sh.id);
    expect(done.status).toBe('approved');
    expect(done.approvedBy).toBe(HUMAN.id);
    expect(done.pickupRef).toBe('pickup-1');
    expect([...s.fake.pickups.values()][0]!.req.idempotencyKey).toBe(pickupIdempotencyKey('ORD-1', 'outbound'));
    expect(await code(s.svc.approveShipment(HUMAN, sh.id))).toBe('ALREADY_DECIDED');
    expect(s.fake.pickups.size).toBe(1);
  });

  it('blad przewoznika: CARRIER_FAILED, przesylka zostaje szkicem', async () => {
    const failing: CarrierPort = {
      requestPickup: async () => Promise.reject(new Error('503')),
      getStatus: async () => 'unknown',
      createShipment: async () => Promise.reject(new Error('503')),
      getLabel: async () => Promise.reject(new Error('503')),
      track: async () => [],
    };
    const s = setup(failing);
    const sh = await draftShipment(s);
    expect(await code(s.svc.approveShipment(HUMAN, sh.id))).toBe('CARRIER_FAILED');
    expect((await s.svc.getShipment(sh.id)).status).toBe('draft');
  });

  it('refreshStatus: tylko po zatwierdzeniu, odzwierciedla status przewoznika', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    expect(await code(s.svc.refreshStatus(HUMAN, sh.id))).toBe('NOT_APPROVED');
    const ap = await s.svc.approveShipment(HUMAN, sh.id);
    expect((await s.svc.refreshStatus(HUMAN, sh.id)).status).toBe('approved');
    s.fake.setStatus(ap.pickupRef!, 'in_transit');
    expect((await s.svc.refreshStatus(HUMAN, sh.id)).status).toBe('in_transit');
    s.fake.setStatus(ap.pickupRef!, 'delivered');
    expect((await s.svc.refreshStatus(HUMAN, sh.id)).status).toBe('delivered');
  });
});

describe('protokol szkody i zwrot', () => {
  it('protokol: dowody 1-20, idempotentny, status damaged, uwaga w inboxie', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    expect(await code(s.svc.recordDamageProtocol(HUMAN, sh.id, ['foto:1']))).toBe('NOT_APPROVED');
    await s.svc.approveShipment(HUMAN, sh.id);
    expect(await code(s.svc.recordDamageProtocol(HUMAN, sh.id, []))).toBe('INVALID');
    expect(await code(s.svc.recordDamageProtocol(HUMAN, sh.id, Array.from({ length: 21 }, (_, i) => `foto:${i}`)))).toBe('INVALID');
    expect(await code(s.svc.recordDamageProtocol(HUMAN, sh.id, ['zly ref!']))).toBe('INVALID');
    const a = await s.svc.recordDamageProtocol(HUMAN, sh.id, ['foto:1', 'foto:2']);
    const b = await s.svc.recordDamageProtocol(HUMAN, sh.id, ['foto:1', 'foto:2']);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.protocol.id).toBe(a.protocol.id);
    expect((await s.svc.getShipment(sh.id)).status).toBe('damaged');
    expect(s.inbox.items.filter((i) => i.type === DAMAGE_INBOX_TYPE)).toHaveLength(1);
  });

  async function delivered(s: ReturnType<typeof setup>) {
    const sh = await draftShipment(s);
    const ap = await s.svc.approveShipment(HUMAN, sh.id);
    s.fake.setStatus(ap.pickupRef!, 'delivered');
    await s.svc.refreshStatus(HUMAN, sh.id);
    return sh;
  }

  it('NEGATYWNY: szkic zwrotu nie wola przewoznika; agent nie zatwierdza; odrzucenie nie wola przewoznika', async () => {
    const s = setup();
    const sh = await delivered(s);
    const before = s.fake.pickups.size;
    const r = await s.svc.scheduleReturnPickup(AGENT, sh.id);
    expect(r.pickup.status).toBe('draft');
    expect(s.fake.pickups.size).toBe(before);
    expect(s.inbox.items.some((i) => i.type === RETURN_PICKUP_INTENT_TYPE)).toBe(true);
    expect(await code(s.svc.decideReturnPickup(AGENT, r.pickup.id, 'approved'))).toBe('FORBIDDEN');
    expect(s.fake.pickups.size).toBe(before);
    const rej = await s.svc.decideReturnPickup(HUMAN, r.pickup.id, 'rejected');
    expect(rej.status).toBe('rejected');
    expect(s.fake.pickups.size).toBe(before);
    expect(await code(s.svc.decideReturnPickup(HUMAN, r.pickup.id, 'approved'))).toBe('ALREADY_DECIDED');
  });

  it('IDEMPOTENCJA: zwrot per przesylka; zatwierdzenie wola przewoznika raz (rodzaj return)', async () => {
    const s = setup();
    const sh = await delivered(s);
    const a = await s.svc.scheduleReturnPickup(HUMAN, sh.id);
    const b = await s.svc.scheduleReturnPickup(HUMAN, sh.id);
    expect(b.created).toBe(false);
    expect(b.pickup.id).toBe(a.pickup.id);
    const ok = await s.svc.decideReturnPickup(HUMAN, a.pickup.id, 'approved');
    expect(ok.status).toBe('approved');
    expect(ok.pickupRef).not.toBeNull();
    expect([...s.fake.pickups.values()].filter((p) => p.req.kind === 'return')).toHaveLength(1);
  });

  it('zwrot tylko po dostarczeniu lub szkodzie', async () => {
    const s = setup();
    const sh = await draftShipment(s);
    expect(await code(s.svc.scheduleReturnPickup(HUMAN, sh.id))).toBe('NOT_APPROVED');
  });
});

describe('port przewoznika w trybie draft', () => {
  it('fake: draft + out, idempotentny po kluczu', async () => {
    const f = new FakeCarrierConnector();
    expect(f.mode).toBe('draft');
    const k = pickupIdempotencyKey('ORD-1', 'outbound');
    const a = await f.requestPickup({ orderRef: 'ORD-1', kind: 'outbound', parcels: 1, idempotencyKey: k });
    const b = await f.requestPickup({ orderRef: 'ORD-1', kind: 'outbound', parcels: 1, idempotencyKey: k });
    expect(b).toEqual({ pickupRef: a.pickupRef, reused: true });
  });
});

describe('PgLogisticsStore (atrapa Queryable)', () => {
  it('reserve: jedna instrukcja z ON CONFLICT DO NOTHING i warunkiem stanu', async () => {
    const calls: string[] = [];
    const res = { order_ref: 'O', sku: 'S', qty: 2, status: 'active', created_at: new Date(T0) };
    const db = {
      async query(text: string) {
        calls.push(text);
        if (text.startsWith('WITH ins')) return { rows: [{ sku: 'S' }] };
        return { rows: [res] };
      },
    };
    const r = await new PgLogisticsStore(db).reserve('S', 2, 'O', new Date(T0).toISOString());
    expect(r.kind).toBe('reserved');
    expect(calls[0]).toMatch(/ON CONFLICT \(order_ref, sku\) DO NOTHING/);
    expect(calls[0]).toMatch(/on_hand - reserved >= \$2/);
  });

  it('reserve: naruszenie CHECK (23514) = insufficient, nie wyjatek', async () => {
    const db = {
      async query(text: string) {
        if (text.startsWith('WITH ins')) throw Object.assign(new Error('check'), { code: '23514' });
        if (text.includes('stock_reservations')) return { rows: [] };
        return { rows: [{ sku: 'S', on_hand: 1, reserved: 1 }] };
      },
    };
    expect(await new PgLogisticsStore(db).reserve('S', 1, 'O', new Date(T0).toISOString())).toEqual({ kind: 'insufficient', available: 0 });
  });

  it('reserve: duplikat (brak wstawienia) zwraca istniejaca rezerwacje', async () => {
    const res = { order_ref: 'O', sku: 'S', qty: 2, status: 'active', created_at: new Date(T0) };
    const db = {
      async query(text: string) {
        return { rows: text.startsWith('WITH ins') ? [] : [res] };
      },
    };
    expect((await new PgLogisticsStore(db).reserve('S', 2, 'O', new Date(T0).toISOString())).kind).toBe('existing');
  });

  it('inny blad bazy jest propagowany; decyzje tylko z draft (warunek w SQL)', async () => {
    const boom = { async query(): Promise<{ rows: Record<string, unknown>[] }> { throw Object.assign(new Error('x'), { code: '08006' }); } };
    await expect(new PgLogisticsStore(boom).reserve('S', 1, 'O', new Date(T0).toISOString())).rejects.toThrow('x');
    const calls: string[] = [];
    const db = { async query(text: string) { calls.push(text); return { rows: [] }; } };
    const st = new PgLogisticsStore(db);
    expect(await st.approveShipment('i', 'u', 'p')).toBeNull();
    expect(await st.decideReturn('i', 'approved', 'u', 'p')).toBeNull();
    expect(calls[0]).toMatch(/status = 'draft' RETURNING/);
    expect(calls[1]).toMatch(/status = 'draft' RETURNING/);
  });
});

describe('trasy /api/v1/logistics/*', () => {
  async function app(role: LogisticsIdentity['role'] | null, enabled = true) {
    const s = setup();
    const a = Fastify();
    registerLogisticsRoutes(a, { ...(enabled ? { service: s.svc } : {}), authenticate: async () => (role ? { id: HUMAN.id, role } : undefined) });
    await a.ready();
    return { a, s };
  }

  it('401 bez uwierzytelnienia, 403 viewer zapis, 409 modul wylaczony', async () => {
    const p = { sku: 'LUM-A', qty: 1, orderRef: 'O-1' };
    expect((await (await app(null)).a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: p })).statusCode).toBe(401);
    expect((await (await app('viewer')).a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: p })).statusCode).toBe(403);
    expect((await (await app('admin', false)).a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: p })).statusCode).toBe(409);
  });

  it('przeplyw: przyjecie, rezerwacja 201 potem 200, ponad stan 409, szkic 202, zatwierdzenie', async () => {
    const { a } = await app('approver');
    expect((await a.inject({ method: 'POST', url: '/api/v1/logistics/stock/LUM-A/receive', payload: { qty: 3 } })).statusCode).toBe(200);
    const r1 = await a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: { sku: 'LUM-A', qty: 2, orderRef: 'O-1' } });
    const r2 = await a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: { sku: 'LUM-A', qty: 2, orderRef: 'O-1' } });
    expect([r1.statusCode, r2.statusCode]).toEqual([201, 200]);
    expect((await a.inject({ method: 'POST', url: '/api/v1/logistics/reservations', payload: { sku: 'LUM-A', qty: 2, orderRef: 'O-2' } })).statusCode).toBe(409);
    const sh = await a.inject({ method: 'POST', url: '/api/v1/logistics/shipments', payload: { orderRef: 'O-1', items: [{ sku: 'LUM-A', qty: 2 }] } });
    expect(sh.statusCode).toBe(202);
    const id = (sh.json() as { shipment: { id: string } }).shipment.id;
    const ap = await a.inject({ method: 'POST', url: `/api/v1/logistics/shipments/${id}/approve` });
    expect(ap.statusCode).toBe(200);
    expect((await a.inject({ method: 'POST', url: `/api/v1/logistics/shipments/${id}/approve` })).statusCode).toBe(409);
    expect((await a.inject({ method: 'GET', url: '/api/v1/logistics/stock/LUM-A' })).json()).toMatchObject({ enabled: true, stock: { reserved: 2 } });
  });

  it('niepoprawna decyzja o zwrocie 400; GET przy wylaczonym module = enabled false', async () => {
    const { a } = await app('admin');
    expect((await a.inject({ method: 'POST', url: '/api/v1/logistics/returns/x/decide', payload: { decision: 'maybe' } })).statusCode).toBe(400);
    const off = await app('viewer', false);
    expect((await off.a.inject({ method: 'GET', url: '/api/v1/logistics/stock/LUM-A' })).json()).toEqual({ enabled: false });
  });
});

describe('wire i definicje procesu/agentow', () => {
  it('modul domyslnie wylaczony, wlaczany tylko LOGISTICS_ENABLED=1', () => {
    const s = setup();
    const w = { db: { async query() { return { rows: [] }; } }, clock: s.clock, audit: s.audit, inbox: s.inbox, carrier: s.fake };
    expect(isLogisticsEnabled({})).toBe(false);
    expect(isLogisticsEnabled({ LOGISTICS_ENABLED: 'true' })).toBe(false);
    expect(createLogistics({ ...w, env: {} })).toBeUndefined();
    expect(createLogistics({ ...w, env: { LOGISTICS_ENABLED: '1' } })?.service).toBeInstanceOf(LogisticsService);
  });

  it('proces i agenci: poprawny YAML, bez em-dash, agenci bez narzedzi wykonawczych', () => {
    const root = resolve(__dirname, '../../../..');
    const proc = readFileSync(resolve(root, 'processes/logistics-fulfilment.yaml'), 'utf8');
    expect(parse(proc)).toBeTruthy();
    expect(proc).toContain(PICKUP_INTENT_TYPE);
    for (const f of ['warehouse-agent', 'carrier-liaison']) {
      const txt = readFileSync(resolve(root, `agents/logistics/${f}.yaml`), 'utf8');
      const y = parse(txt) as { tools: string[]; max_autonomy: number };
      expect(y.max_autonomy).toBeLessThanOrEqual(1);
      expect(y.tools).not.toContain('execute_intent');
      expect(txt).not.toContain('—');
    }
    expect(proc).not.toContain('—');
  });
});
