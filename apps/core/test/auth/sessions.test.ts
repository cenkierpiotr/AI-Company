import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { InMemorySessionStore, SessionService } from '../../src/auth/sessions.js';

const HOUR = 3_600_000;
function setup() {
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const store = new InMemorySessionStore();
  const svc = new SessionService({ store, clock, idleTtlMs: HOUR, absoluteTtlMs: 8 * HOUR });
  return { clock, store, svc };
}

describe('SessionService', () => {
  it('tworzy nieprzejrzysty token, a w magazynie trzyma tylko hash', async () => {
    const { svc, store } = setup();
    const { token, session } = await svc.create('acc-1');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify([...store.all()])).not.toContain(token);
  });

  it('resolve zwraca sesję i przesuwa limit bezczynności', async () => {
    const { svc, clock } = setup();
    const { token } = await svc.create('acc-1');
    clock.advance(30 * 60_000);
    const s = await svc.resolve(token);
    expect(s?.accountId).toBe('acc-1');
    clock.advance(45 * 60_000);
    expect(await svc.resolve(token)).toBeDefined();
  });

  it('wygasa po bezczynności', async () => {
    const { svc, clock } = setup();
    const { token } = await svc.create('acc-1');
    clock.advance(HOUR + 1);
    expect(await svc.resolve(token)).toBeUndefined();
  });

  it('wygasa bezwzględnie mimo aktywności', async () => {
    const { svc, clock } = setup();
    const { token } = await svc.create('acc-1');
    for (let i = 0; i < 10; i++) {
      clock.advance(50 * 60_000);
      await svc.resolve(token);
    }
    expect(await svc.resolve(token)).toBeUndefined();
  });

  it('revoke unieważnia, revokeAll unieważnia wszystkie sesje konta', async () => {
    const { svc } = setup();
    const a = await svc.create('acc-1');
    const b = await svc.create('acc-1');
    const c = await svc.create('acc-2');
    await svc.revoke(a.token);
    expect(await svc.resolve(a.token)).toBeUndefined();
    await svc.revokeAll('acc-1');
    expect(await svc.resolve(b.token)).toBeUndefined();
    expect(await svc.resolve(c.token)).toBeDefined();
  });

  it('nieznany lub zniekształcony token daje undefined', async () => {
    const { svc } = setup();
    expect(await svc.resolve('')).toBeUndefined();
    expect(await svc.resolve('x'.repeat(43))).toBeUndefined();
  });
});
