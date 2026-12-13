import { describe, expect, it } from 'vitest';
import { pickupIdempotencyKey, type CarrierPort, type ShipmentRequest } from './index.js';

/**
 * Wspolny test kontraktowy portu przewoznika dla K12-K14 i atrapy. Import: `@acos/connector-carrier/contract`.
 * `make` zwraca swiezy port (dla adapterow HTTP: z atrapa transportu zwracajaca odpowiedzi z dokumentacji).
 */
export function runCarrierContract(make: () => CarrierPort | Promise<CarrierPort>, label = 'CarrierPort'): void {
  const shipReq = (key: string, parcels = 1): ShipmentRequest => ({
    orderRef: 'ORD-C',
    senderRef: 'addr-sender',
    recipientRef: 'addr-recipient',
    parcels: Array.from({ length: parcels }, () => ({ weightGrams: 1500 })),
    idempotencyKey: key,
  });

  describe(`kontrakt ${label}`, () => {
    it('requestPickup jest idempotentny po kluczu', async () => {
      const c = await make();
      const key = pickupIdempotencyKey('ORD-C', 'outbound');
      const a = await c.requestPickup({ orderRef: 'ORD-C', kind: 'outbound', parcels: 1, idempotencyKey: key });
      const b = await c.requestPickup({ orderRef: 'ORD-C', kind: 'outbound', parcels: 1, idempotencyKey: key });
      expect(a.reused).toBe(false);
      expect(b).toEqual({ pickupRef: a.pickupRef, reused: true });
      expect(await c.getStatus(a.pickupRef)).not.toBe('unknown');
    });

    it('createShipment: lista przewozowy na paczke i idempotencja', async () => {
      const c = await make();
      const a = await c.createShipment(shipReq('k-1', 2));
      expect(a.reused).toBe(false);
      expect(a.waybills).toHaveLength(2);
      expect(new Set(a.waybills).size).toBe(2);
      const b = await c.createShipment(shipReq('k-1', 2));
      expect(b.reused).toBe(true);
      expect(b.shipmentRef).toBe(a.shipmentRef);
      expect(b.waybills).toEqual(a.waybills);
    });

    it('createShipment odrzuca przesylke bez paczek', async () => {
      const c = await make();
      await expect(c.createShipment(shipReq('k-0', 0))).rejects.toThrow();
    });

    it('getLabel zwraca niepusty plik z mime, rzuca dla nieznanej przesylki', async () => {
      const c = await make();
      const s = await c.createShipment(shipReq('k-2'));
      const l = await c.getLabel(s.shipmentRef);
      expect(l.mime).toMatch(/^[a-z]+\/[\w.+-]+$/);
      expect(l.bytes.byteLength).toBeGreaterThan(0);
      await expect(c.getLabel('nie-ma')).rejects.toThrow();
    });

    it('track: zdarzenia dla znanego listu, pusta tablica dla nieznanego', async () => {
      const c = await make();
      const s = await c.createShipment(shipReq('k-3'));
      const ev = await c.track(s.waybills[0]!);
      expect(ev.length).toBeGreaterThan(0);
      for (const e of ev) {
        expect(Number.isNaN(Date.parse(e.at))).toBe(false);
        expect(e.code.length).toBeGreaterThan(0);
      }
      expect(await c.track('NIE-MA')).toEqual([]);
    });
  });
}
