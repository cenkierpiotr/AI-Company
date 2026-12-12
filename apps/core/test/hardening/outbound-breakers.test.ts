import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { createMailSender } from '../../src/compose.js';
import { AdsBreakerOpenError, AdsSpendGuard } from '../../src/marketing/ads-breaker.js';
import { MailRateLimitError, mailMaxPerMinFromEnv } from '../../src/outbound/send-limit.js';
import { InMemoryCounterStore } from '../../src/safety/counter-store.js';

const ENV = { MAIL_MODE: 'smtp', MAIL_REAL_DECISION_REF: 'dec-1', SMTP_HOST: 'h', SMTP_FROM: 'a@b.pl' };

describe('limit poczty wychodzącej 50/min', () => {
  it('domyślnie 50, ENV nadpisuje, śmieci wracają do 50', () => {
    expect(mailMaxPerMinFromEnv({})).toBe(50);
    expect(mailMaxPerMinFromEnv({ ACOS_MAIL_MAX_PER_MIN: '7' })).toBe(7);
    expect(mailMaxPerMinFromEnv({ ACOS_MAIL_MAX_PER_MIN: '0' })).toBe(50);
  });
  it('51. wiadomość w minucie jest blokowana, po oknie znów działa', async () => {
    const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
    const delivered: unknown[] = [];
    const { sender } = createMailSender(ENV, () => ({ deliver: async (m) => void delivered.push(m) }), new InMemoryCounterStore(clock));
    for (let i = 0; i < 50; i++) await sender.send({ to: 'x@y.pl', subject: 's', text: 't' });
    await expect(sender.send({ to: 'x@y.pl', subject: 's', text: 't' })).rejects.toBeInstanceOf(MailRateLimitError);
    expect(delivered).toHaveLength(50);
    clock.advance(60_001);
    await sender.send({ to: 'x@y.pl', subject: 's', text: 't' });
    expect(delivered).toHaveLength(51);
  });
});

describe('circuit breaker reklam (>20%/h)', () => {
  const cfg = { maxGrowthPct: 20, cooldownMs: 3_600_000, minBaselineMinor: 1000 };
  it('otwiera się po wzroście ponad 20% względem poprzedniej godziny i blokuje wywołania', async () => {
    const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
    const g = new AdsSpendGuard(new InMemoryCounterStore(clock), () => clock.now().getTime(), cfg);
    expect(await g.recordSpend(10_000)).toBe(false);
    clock.advance(3_600_000);
    expect(await g.recordSpend(11_000)).toBe(false);
    await g.assertAllowed();
    expect(await g.recordSpend(1_500)).toBe(true);
    await expect(g.assertAllowed()).rejects.toBeInstanceOf(AdsBreakerOpenError);
    await g.reset();
    await g.assertAllowed();
  });
  it('brak bazy (poprzednia godzina poniżej minimum) nie otwiera breakera', async () => {
    const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
    const g = new AdsSpendGuard(new InMemoryCounterStore(clock), () => clock.now().getTime(), cfg);
    expect(await g.recordSpend(500_000)).toBe(false);
  });
});
