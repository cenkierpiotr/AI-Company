import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

async function tryAt(iso: string) {
  const s = setup({ now: new Date(iso) });
  s.draft('d1', 100_000n);
  s.approve('d1', ['p1', 'cfo']);
  return { s, r: await s.handler.handle({ draftId: 'd1', correlationId: 'c' }) };
}

describe('payment night guard', () => {
  it('19:00 Warszawa (UTC 18:00) blokuje, bank nie jest wolany', async () => {
    const { s, r } = await tryAt('2026-12-01T18:00:00Z');
    expect(r).toMatchObject({ ok: false, code: 'NIGHT_QUIET' });
    expect(s.bank.calls).toBe(0);
  });
  it('06:54 blokuje, 06:55 przechodzi (zima)', async () => {
    expect((await tryAt('2026-12-02T05:54:00Z')).r.ok).toBe(false);
    expect((await tryAt('2026-12-02T05:55:00Z')).r.ok).toBe(true);
  });
  it('dziala niezaleznie od TZ procesu (TZ=UTC)', async () => {
    const prev = process.env['TZ'];
    process.env['TZ'] = 'UTC';
    try {
      // 17:30 UTC latem = 19:30 Warszawa: noc
      const { r } = await tryAt('2026-07-01T17:30:00Z');
      expect(r).toMatchObject({ code: 'NIGHT_QUIET' });
    } finally {
      if (prev === undefined) delete process.env['TZ'];
      else process.env['TZ'] = prev;
    }
  });
});
