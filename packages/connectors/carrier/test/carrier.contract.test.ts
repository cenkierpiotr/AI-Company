import { describe, expect, it } from 'vitest';
import { FakeCarrierConnector, pickupIdempotencyKey } from '../src/index.js';
import { runCarrierContract } from '../src/contract.js';

describe('FakeCarrierConnector', () => {
  it('tryb draft, kierunek out', () => {
    const c = new FakeCarrierConnector();
    expect(c.mode).toBe('draft');
    expect(c.direction).toBe('out');
  });

  it('ten sam klucz idempotencji zwraca to samo zlecenie', async () => {
    const c = new FakeCarrierConnector();
    const key = pickupIdempotencyKey('ORD-1', 'outbound');
    const a = await c.requestPickup({ orderRef: 'ORD-1', kind: 'outbound', parcels: 1, idempotencyKey: key });
    const b = await c.requestPickup({ orderRef: 'ORD-1', kind: 'outbound', parcels: 1, idempotencyKey: key });
    expect(a.reused).toBe(false);
    expect(b).toEqual({ pickupRef: a.pickupRef, reused: true });
    expect(c.pickups.size).toBe(1);
  });

  it('klucze dla wysylki i zwrotu sa rozne', () => {
    expect(pickupIdempotencyKey('ORD-1', 'outbound')).not.toBe(pickupIdempotencyKey('ORD-1', 'return'));
  });

  it('status: requested po zleceniu, unknown dla nieznanego, zmiana przez setStatus', async () => {
    const c = new FakeCarrierConnector();
    const r = await c.requestPickup({ orderRef: 'ORD-2', kind: 'return', parcels: 2, idempotencyKey: 'k' });
    expect(await c.getStatus(r.pickupRef)).toBe('requested');
    c.setStatus(r.pickupRef, 'delivered');
    expect(await c.getStatus(r.pickupRef)).toBe('delivered');
    expect(await c.getStatus('nie-ma')).toBe('unknown');
  });

  it('odrzuca niedodatnia liczbe paczek', async () => {
    await expect(new FakeCarrierConnector().requestPickup({ orderRef: 'O', kind: 'outbound', parcels: 0, idempotencyKey: 'k' })).rejects.toThrow();
  });
});

runCarrierContract(() => new FakeCarrierConnector(), 'FakeCarrierConnector');
