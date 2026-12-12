import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  AsteriskAriAdapter,
  FreeSwitchAdapter,
  GenericHttpAdapter,
  JasminSmsAdapter,
  parseJasminSendResponse,
  signDlrToken,
  signWebhook,
  verifyDlrToken,
  verifyWebhook,
  type HttpClient,
  type RecipientResolver,
} from '../../src/channels/index.js';

// H-05: fuzz/property weryfikacji HMAC webhookow i parserow odpowiedzi/callbackow telefonii.
const RUNS = { numRuns: 300, seed: 31 };
const T0_MS = Date.parse('2026-12-01T12:00:00Z');
const TS = String(Math.floor(T0_MS / 1000));
const REF = '44444444-4444-4444-8444-444444444444';
const resolver: RecipientResolver = { numberFor: async () => '+48600100200', refForNumber: async () => REF };

const hex64 = fc.stringMatching(/^[0-9a-f]{64}$/);
const junkJson: fc.Arbitrary<unknown> = fc.jsonValue();
const junkAny: fc.Arbitrary<unknown> = fc.oneof(
  junkJson,
  fc.constantFrom(undefined, null, NaN, Infinity, 0, -1, '', 'x', [], {}, [[]], { id: {} }, { id: [], type: [] }),
  fc.anything(),
);

describe('HMAC webhookow: property', () => {
  const clock = new FakeClock(new Date(T0_MS));

  it('poprawny podpis zawsze przechodzi (z prefiksem i bez, dowolna wielkosc liter hex)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), fc.string({ maxLength: 500 }), fc.boolean(), fc.boolean(), (secret, body, prefix, upper) => {
        let sig = signWebhook(secret, TS, body);
        if (upper) sig = sig.toUpperCase();
        const v = verifyWebhook({ secret, rawBody: body, timestampHeader: TS, signatureHeader: prefix ? `sha256=${sig}` : sig, clock });
        expect(v).toEqual({ ok: true });
      }),
      RUNS,
    );
  });

  it('zmiana body, sekretu lub znacznika czasu uniewaznia podpis', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 40 }), fc.string({ maxLength: 200 }), fc.string({ minLength: 1, maxLength: 40 }), fc.string({ maxLength: 200 }), (secret, body, other, body2) => {
        const sig = signWebhook(secret, TS, body);
        const base = { secret, rawBody: body, timestampHeader: TS, signatureHeader: sig, clock };
        if (body2 !== body) expect(verifyWebhook({ ...base, rawBody: body2 })).toMatchObject({ ok: false, reasonCode: 'signature_invalid' });
        if (other !== secret) expect(verifyWebhook({ ...base, secret: other })).toMatchObject({ ok: false, reasonCode: 'signature_invalid' });
        const ts2 = String(Number(TS) + 1);
        expect(verifyWebhook({ ...base, timestampHeader: ts2 })).toMatchObject({ ok: false, reasonCode: 'signature_invalid' });
      }),
      RUNS,
    );
  });

  it('smieciowe naglowki: nigdy wyjatek, nigdy ok bez poprawnego podpisu', () => {
    const header = fc.oneof(fc.constant(undefined), fc.string({ maxLength: 100 }), hex64, hex64.map((h) => `sha256=${h}`), fc.string({ maxLength: 20 }).map((s) => `sha256=${s}`));
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), fc.string({ maxLength: 100 }), header, header, (secret, body, sigH, tsH) => {
        const v = verifyWebhook({ secret, rawBody: body, signatureHeader: sigH, timestampHeader: tsH, clock });
        if (v.ok) {
          // ok tylko gdy sygnatura zgadza sie z HMAC dla znacznika czasu z naglowka
          const provided = (sigH ?? '').replace(/^sha256=/, '').toLowerCase();
          expect(provided).toBe(signWebhook(secret, tsH ?? '', body));
        } else {
          expect(['signature_missing', 'signature_invalid', 'timestamp_invalid', 'timestamp_stale']).toContain(v.reasonCode);
        }
      }),
      RUNS,
    );
  });

  it('znacznik czasu poza tolerancja (w obie strony) odrzucony jako stale, takze dla ogromnych wartosci', () => {
    fc.assert(
      fc.property(fc.integer({ min: 301, max: 99_999_999_999 }), fc.boolean(), (delta, future) => {
        const t = future ? Number(TS) + delta : Math.max(0, Number(TS) - delta);
        const ts = String(t);
        if (ts.length > 12) return;
        if (Math.abs(T0_MS - t * 1000) <= 300_000) return;
        const sig = signWebhook('s', ts, 'b');
        expect(verifyWebhook({ secret: 's', rawBody: 'b', timestampHeader: ts, signatureHeader: sig, clock })).toMatchObject({ ok: false, reasonCode: 'timestamp_stale' });
      }),
      RUNS,
    );
  });

  it('token DLR: tylko dokladny token dla kanalu i sekretu', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 30 }), fc.string({ maxLength: 30 }), fc.string({ maxLength: 80 }), (secret, channel, junk) => {
        const t = signDlrToken(secret, channel);
        expect(verifyDlrToken(secret, channel, t)).toBe(true);
        expect(verifyDlrToken(secret, channel, t.toUpperCase())).toBe(true);
        expect(verifyDlrToken(secret, `${channel}x`, t)).toBe(false);
        expect(verifyDlrToken('', channel, t)).toBe(false);
        expect(verifyDlrToken(secret, channel, undefined)).toBe(false);
        if (junk.toLowerCase() !== t) expect(verifyDlrToken(secret, channel, junk)).toBe(false);
      }),
      RUNS,
    );
  });
});

describe('parsery telefonii: fuzz', () => {
  const jasmin = new JasminSmsAdapter({ code: 'sms-j', resolver });
  const ari = new AsteriskAriAdapter({ code: 'sip-a', resolver, app: 'acos' });
  const fs = new FreeSwitchAdapter({ code: 'sip-f', resolver });
  const gen = new GenericHttpAdapter({ code: 'gen', resolver, kind: 'sms', path: '/x' });

  it('parseCallEvent / parseSmsCallback: nigdy wyjatek; wynik ma niepuste identyfikatory', () => {
    fc.assert(
      fc.property(junkAny, (p) => {
        for (const a of [ari, fs, gen]) {
          const e = a.parseCallEvent(p);
          if (e) {
            expect(e.callId.length).toBeGreaterThan(0);
            expect(['ringing', 'answered', 'ended', 'failed']).toContain(e.type);
          }
        }
        for (const a of [jasmin, gen]) {
          const r = a.parseSmsCallback(p);
          if (r?.status) {
            expect(r.status.messageId.length).toBeGreaterThan(0);
            expect(['queued', 'delivered', 'failed']).toContain(r.status.state);
          }
          if (r?.reply) {
            expect(r.reply.from.length).toBeGreaterThan(0);
            expect(r.reply.body.length).toBeGreaterThan(0);
          }
        }
      }),
      RUNS,
    );
  });

  it('brakujace pola: obiekty z losowym podzbiorem kluczy zdarzen daja null lub poprawny wynik', () => {
    const val = fc.oneof(fc.string({ maxLength: 10 }), fc.constant(null), fc.integer(), fc.constant({}), fc.constantFrom('StasisStart', 'ChannelDestroyed', 'ChannelStateChange', 'Up', 'CHANNEL_ANSWER', 'call', 'status', 'reply', 'DELIVRD', 'ESME_RINVDSTADR'));
    const keys = ['type', 'channel', 'cause_txt', 'state', 'id', 'event', 'Event-Name', 'Unique-ID', 'Hangup-Cause', 'message_status', 'err', 'from', 'content', 'body', 'errorCode', 'cause'];
    const obj = fc.dictionary(fc.constantFrom(...keys), fc.oneof(val, fc.dictionary(fc.constantFrom('id', 'state'), val)));
    fc.assert(
      fc.property(obj, (p) => {
        for (const a of [ari, fs, gen]) a.parseCallEvent(p);
        for (const a of [jasmin, gen]) a.parseSmsCallback(p);
      }),
      RUNS,
    );
  });

  it('parseJasminSendResponse: tylko Success "<id>" z id do 128 znakow bez cudzyslowu', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (s) => {
        const r = parseJasminSendResponse(s);
        if (r.ok) {
          expect(r.id.length).toBeGreaterThan(0);
          expect(r.id.length).toBeLessThanOrEqual(128);
          expect(r.id).not.toContain('"');
        }
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.stringMatching(/^[^"]{1,128}$/), (id) => {
        expect(parseJasminSendResponse(`Success "${id}"`)).toEqual({ ok: true, id });
      }),
      RUNS,
    );
  });

  it('send() w trybie live: smieciowa odpowiedz dostawcy daje SendOutcome (bez wyjatku)', async () => {
    const bodies = fc.oneof(fc.string({ maxLength: 300 }), fc.json(), fc.constantFrom('', '{', 'null', '[]', '{"id":{}}', '{"id":""}', '{"id":123}', 'Success ""', 'Success "'));
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 100, max: 599 }), bodies, async (status, body) => {
        const http: HttpClient = async () => ({ status, body });
        const live = { resolver, mode: 'live' as const, http, baseUrl: 'https://p.example.com' };
        const adapters = [
          new JasminSmsAdapter({ ...live, code: 'sms-j', secrets: { username: 'u', password: 'p' } }),
          new AsteriskAriAdapter({ ...live, code: 'sip-a', app: 'acos', secrets: { user: 'u', pass: 'p' } }),
          new GenericHttpAdapter({ ...live, code: 'gen', kind: 'sms', path: '/x', secrets: { bearer: 'b' } }),
        ];
        for (const a of adapters) {
          const out = await a.send(await a.prepare({ recipientRef: REF, body: { text: 'x' } }));
          expect(typeof out.ok).toBe('boolean');
          if (out.ok) expect(out.externalRef.length).toBeGreaterThan(0);
          else expect(out.reasonCode.length).toBeGreaterThan(0);
          const st = await a.status('abc');
          expect(['queued', 'delivered', 'failed', 'unknown']).toContain(st);
        }
      }),
      { numRuns: 150, seed: 31 },
    );
  });
});
