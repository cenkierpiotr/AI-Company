import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { InMemoryNotificationQueue, NotificationDispatcher, PgNotificationQueue } from '../../src/notify/index.js';
import type { Queryable } from '../../src/safety/counter-store.js';

function fake(rows: Record<string, unknown>[] = []) {
  const calls: { text: string; params?: unknown[] }[] = [];
  const db: Queryable = { query: async (text, params) => (calls.push({ text, ...(params ? { params } : {}) }), { rows }) };
  return { db, calls };
}
const N = { kind: 'approval', channel: 'default', ref: 'r1' } as const;

describe('PgNotificationQueue', () => {
  it('add jest idempotentny (ON CONFLICT DO NOTHING) ze stalym kluczem', async () => {
    const a = fake();
    const q = new PgNotificationQueue(a.db);
    const at = new Date('2026-12-01T07:00:00Z');
    await q.add('p', N, at);
    await q.add('p', N, at);
    expect(a.calls[0]!.text).toMatch(/ON CONFLICT \(person_id, dedupe_key\) DO NOTHING/);
    expect(a.calls[0]!.params![4]).toBe(a.calls[1]!.params![4]);
  });
  it('due mapuje wiersze i filtruje pending + next_attempt_at', async () => {
    const at = new Date('2026-12-01T07:00:00Z');
    const a = fake([{ id: 'u1', person_id: 'p', kind: 'approval', channel: 'default', ref: 'r1', release_at: at }]);
    const r = await new PgNotificationQueue(a.db).due(new Date());
    expect(r).toEqual([{ id: 'u1', personId: 'p', notification: N, releaseAt: at }]);
    expect(a.calls[0]!.text).toMatch(/status = 'pending' AND next_attempt_at <= \$1/);
  });
  it('markFailed liczy proby, ustawia backoff i dead po limicie; markReleased tylko z pending', async () => {
    const a = fake();
    const q = new PgNotificationQueue(a.db, { maxAttempts: 3 });
    await q.markFailed('u1', 'boom', new Date());
    await q.markReleased('u1');
    expect(a.calls[0]!.text).toMatch(/'dead'/);
    expect(a.calls[0]!.params![2]).toBe(3);
    expect(a.calls[1]!.text).toMatch(/status = 'pending'/);
  });
  it('dispatcher przekazuje blad dostarczenia do markFailed', async () => {
    const failed: string[] = [];
    class Q extends InMemoryNotificationQueue {
      async markFailed(_id: string, e: string): Promise<void> {
        failed.push(e);
      }
    }
    const q = new Q();
    await q.add('p', N, new Date(0));
    const d = new NotificationDispatcher({
      clock: new FakeClock(new Date(1000)), queue: q, prefs: { get: async () => ({}) as never },
      deliver: async () => { throw new Error('x'); },
    });
    expect(await d.releaseDue()).toEqual({ released: 0, failed: 1 });
    expect(failed).toEqual(['x']);
  });
});
