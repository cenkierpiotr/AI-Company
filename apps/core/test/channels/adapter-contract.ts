import { describe, expect, it } from 'vitest';
import type { ChannelAdapter, ChannelMessage } from '../../src/channels/index.js';

export interface ContractCase {
  name: string;
  make: () => ChannelAdapter;
  validBody: unknown;
  invalidBody: unknown;
}

const REASON = /^[a-z0-9_]{1,64}$/;
const RECIPIENT = '44444444-4444-4444-8444-444444444444';

// Wspolny pakiet kontraktowy ChannelAdapter, uruchamiany dla kazdego adaptera.
export function runAdapterContract(c: ContractCase): void {
  const msg = (body: unknown): ChannelMessage => ({ recipientRef: RECIPIENT, body });

  describe(`kontrakt ChannelAdapter: ${c.name}`, () => {
    it('kod i rodzaj sa poprawne', () => {
      const a = c.make();
      expect(a.code).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
      expect(a.kind).toBeTruthy();
    });

    it('validate: poprawna tresc ok, zla z kodem technicznym, pusty odbiorca odrzucony', () => {
      const a = c.make();
      expect(a.validate(msg(c.validBody))).toEqual({ ok: true });
      const bad = a.validate(msg(c.invalidBody));
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.reasonCode).toMatch(REASON);
      expect(a.validate({ recipientRef: '', body: c.validBody }).ok).toBe(false);
    });

    it('prepare nie wysyla, send zwraca externalRef, status queued', async () => {
      const a = c.make();
      const p = await a.prepare(msg(c.validBody));
      expect(p).toMatchObject({ channel: a.code, recipientRef: RECIPIENT });
      const r = await a.send(p);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.externalRef).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
        expect(await a.status(r.externalRef)).toBe('queued');
      }
    });

    it('send obcej wiadomosci (inny kanal) jest odrzucany', async () => {
      const a = c.make();
      const r = await a.send({ channel: 'inny', recipientRef: RECIPIENT, payload: c.validBody });
      expect(r).toEqual({ ok: false, reasonCode: 'channel_mismatch' });
    });

    it('status nieznanego ref to unknown, cancel nieznanego to false', async () => {
      const a = c.make();
      expect(await a.status('brak-ref')).toBe('unknown');
      expect(await a.cancel('brak-ref')).toBe(false);
    });

    it('cancel wiadomosci w kolejce dziala raz', async () => {
      const a = c.make();
      const r = await a.send(await a.prepare(msg(c.validBody)));
      if (!r.ok) throw new Error('send');
      expect(await a.cancel(r.externalRef)).toBe(true);
      expect(await a.cancel(r.externalRef)).toBe(false);
      expect(await a.status(r.externalRef)).toBe('failed');
    });

    it('kolejne wysylki dostaja rozne ref', async () => {
      const a = c.make();
      const r1 = await a.send(await a.prepare(msg(c.validBody)));
      const r2 = await a.send(await a.prepare(msg(c.validBody)));
      expect(r1.ok && r2.ok && r1.externalRef !== r2.externalRef).toBe(true);
    });
  });
}
