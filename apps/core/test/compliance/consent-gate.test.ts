import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  ConsentGate,
  InMemoryConsentStore,
  InMemorySuppressionList,
  emailHmac,
  isStopReply,
  issueUnsubscribeToken,
  normalizeEmail,
  verifyUnsubscribeToken,
} from '../../src/compliance/consent-gate.js';

const key = Buffer.from('k'.repeat(32));
const other = Buffer.from('z'.repeat(32));

function setup() {
  const clock = new FakeClock(new Date('2026-12-02T10:00:00Z'));
  const suppression = new InMemorySuppressionList();
  const consents = new InMemoryConsentStore();
  return { clock, suppression, consents, gate: new ConsentGate({ key, suppression, consents, clock }) };
}

describe('normalizacja i HMAC adresu', () => {
  it('wielkosc liter, spacje i alias +tag daja ten sam hash', () => {
    expect(normalizeEmail('  Jan.Kowalski+oferta@Example.PL ')).toBe('jan.kowalski@example.pl');
    expect(emailHmac(key, 'A+x@B.pl')).toBe(emailHmac(key, 'a@b.pl'));
    expect(emailHmac(key, 'a@b.pl')).not.toBe(emailHmac(other, 'a@b.pl'));
    expect(emailHmac(key, 'a@b.pl')).toMatch(/^[0-9a-f]{64}$/);
  });
  it('odrzuca niepoprawny adres', () => {
    expect(() => normalizeEmail('bez-malpy')).toThrow();
    expect(() => normalizeEmail('@b.pl')).toThrow();
    expect(() => normalizeEmail('a@')).toThrow();
  });
});

describe('ConsentGate', () => {
  it('lista wykluczen blokuje niezaleznie od podstawy i od aliasu', async () => {
    const { gate, suppression } = setup();
    await suppression.add(emailHmac(key, 'a@b.pl'), 'unsubscribe');
    const d = await gate.check({ email: 'A+tag@B.pl', basis: 'legitimate_interest', purpose: 'outreach' });
    expect(d).toEqual({ allowed: false, reason: 'suppressed' });
  });

  it('podstawa zgoda wymaga aktywnej zgody na cel; wycofanie ja odbiera', async () => {
    const { gate, consents } = setup();
    const req = { email: 'a@b.pl', basis: 'consent' as const, purpose: 'newsletter' };
    expect(await gate.check(req)).toEqual({ allowed: false, reason: 'consent_missing' });
    await consents.grant(emailHmac(key, 'a@b.pl'), 'newsletter', 'form:2026-12-02', new Date('2026-12-02T09:00:00Z'));
    expect(await gate.check(req)).toEqual({ allowed: true, reason: 'ok' });
    await consents.withdraw(emailHmac(key, 'a@b.pl'), 'newsletter', new Date('2026-12-02T09:30:00Z'));
    expect(await gate.check(req)).toEqual({ allowed: false, reason: 'consent_missing' });
  });

  it('prawnie uzasadniony interes nie wymaga zgody, ale podstawa contract/brak jest odrzucana', async () => {
    const { gate } = setup();
    expect(await gate.check({ email: 'a@b.pl', basis: 'legitimate_interest', purpose: 'outreach' })).toEqual({
      allowed: true,
      reason: 'ok',
    });
    expect(await gate.check({ email: 'a@b.pl', basis: undefined, purpose: 'outreach' })).toEqual({
      allowed: false,
      reason: 'no_legal_basis',
    });
  });

  it('wypisanie przez token dodaje do listy wykluczen i wycofuje zgody', async () => {
    const { gate, consents } = setup();
    await consents.grant(emailHmac(key, 'a@b.pl'), 'newsletter', 'form:1', new Date('2026-12-02T09:00:00Z'));
    const token = issueUnsubscribeToken(key, 'A@b.pl');
    await gate.unsubscribe(token, 'unsubscribe');
    expect(await gate.check({ email: 'a@b.pl', basis: 'consent', purpose: 'newsletter' })).toEqual({
      allowed: false,
      reason: 'suppressed',
    });
  });

  it('fail closed: blad magazynu listy wykluczen = odmowa', async () => {
    const { clock, consents } = setup();
    const broken = {
      has: async () => {
        throw new Error('db down');
      },
      add: async () => undefined,
    };
    const gate = new ConsentGate({ key, suppression: broken, consents, clock });
    expect(await gate.check({ email: 'a@b.pl', basis: 'legitimate_interest', purpose: 'outreach' })).toEqual({
      allowed: false,
      reason: 'suppression_unavailable',
    });
  });
});

describe('token wypisania i STOP', () => {
  it('token jest podpisany i odporny na manipulacje', () => {
    const t = issueUnsubscribeToken(key, 'a@b.pl');
    expect(verifyUnsubscribeToken(key, t)).toBe(emailHmac(key, 'a@b.pl'));
    expect(verifyUnsubscribeToken(other, t)).toBeNull();
    expect(verifyUnsubscribeToken(key, `${t}x`)).toBeNull();
    expect(verifyUnsubscribeToken(key, 'smieci')).toBeNull();
    expect(t).not.toContain('@');
  });
  it('rozpoznaje odpowiedz STOP', () => {
    for (const s of ['STOP', ' stop. ', 'Wypisz mnie', 'rezygnuję']) expect(isStopReply(s)).toBe(true);
    for (const s of ['nie stop', 'prosze o oferte', '']) expect(isStopReply(s)).toBe(false);
  });
});
