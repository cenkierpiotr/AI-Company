import { describe, expect, it } from 'vitest';
import { LEAD_EMAIL, PURPOSE, makeEnv } from './harness.js';

// M4-T08: SLA wypisania. Od odpowiedzi "STOP" do wpisu w suppression i anulowania kolejki < 1 min (FakeClock).

const SLA_MS = 60_000;

describe('unsubscribe SLA', () => {
  it('STOP: suppression i anulowanie kolejki w czasie < 1 min', async () => {
    const env = await makeEnv('on');
    const t0 = env.clock.nowMs();
    const r = await env.inbox.handle({ from: LEAD_EMAIL, body: 'STOP' });
    expect(r.suppressedAtMs).not.toBeNull();
    expect(r.canceledAtMs).not.toBeNull();
    expect(r.suppressedAtMs! - t0).toBeLessThan(SLA_MS);
    expect(r.canceledAtMs! - t0).toBeLessThan(SLA_MS);
    expect(r.canceled).toBe(2);
    expect(env.queue.queuedFor(env.leadHash)).toBe(0);
    expect(await env.consents.isActive(env.leadHash, PURPOSE)).toBe(false);
    expect((await env.gate.check({ email: LEAD_EMAIL, basis: 'legitimate_interest', purpose: PURPOSE })).reason).toBe(
      'suppressed',
    );
  });

  it('po STOP kolejne zgloszenie wysylki jest zablokowane przez bramke zgod', async () => {
    const env = await makeEnv('on');
    await env.inbox.handle({ from: LEAD_EMAIL, body: 'Wypisz mnie' });
    env.clock.advance(SLA_MS);
    const d = await env.gate.check({ email: LEAD_EMAIL, basis: 'consent', purpose: PURPOSE });
    expect(d.allowed).toBe(false);
  });

  it('art. 17: shredding w SLA, potwierdzony w audycie i w logu niszczenia klucza', async () => {
    const env = await makeEnv('on');
    const t0 = env.clock.nowMs();
    const r = await env.inbox.handle({ from: LEAD_EMAIL, body: 'Art. 17 RODO: usun moje dane z waszych baz' });
    expect(r.shredded).toBe(true);
    expect(r.canceledAtMs! - t0).toBeLessThan(SLA_MS);
    expect(env.shredLog).toHaveLength(1);
    expect(env.shredLog[0]!.subjectId).toBe(env.leadHash);
    const actions = env.audit.entries.map((e) => e.action);
    expect(actions).toContain('leadgen.erasure.shredded');
    await expect(env.keys.getDek(env.leadHash)).rejects.toMatchObject({ code: 'SUBJECT_SHREDDED' });
    // klucz innego leada nietkniety
    await expect(env.keys.getDek(env.otherHash)).resolves.toBeDefined();
  });

  it('STOP od niezweryfikowanego nadawcy nie wypisuje leada', async () => {
    const env = await makeEnv('on');
    const r = await env.inbox.handle({ from: 'ktos@inna-domena.example', body: 'STOP' });
    expect(r.suppressedAtMs).toBeNull();
    expect(env.queue.queuedFor(env.leadHash)).toBe(2);
  });
});
