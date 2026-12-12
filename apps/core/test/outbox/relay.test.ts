import type { AuditEntry, AuditSink } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { OUTBOX_DLQ_SUBJECT, OutboxRelay, backoffMs, type RelayPublish } from '../../src/outbox/relay.js';
import { MemoryOutboxStore } from './memory-store.js';

const ENV = (n: number) => ({
  id: `urn:uuid:00000000-0000-4000-8000-00000000000${n}`,
  actor: { kind: 'system', id: 'core' },
  idempotency_key: `k-${n}`,
});

class FakeAudit implements AuditSink {
  entries: AuditEntry[] = [];
  async append(e: AuditEntry): Promise<void> {
    this.entries.push(e);
  }
}

function setup(publish: RelayPublish) {
  const store = new MemoryOutboxStore();
  const audit = new FakeAudit();
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const relay = new OutboxRelay({ store, publish, audit, clock });
  return { store, audit, clock, relay };
}

describe('backoffMs', () => {
  it('rośnie wykładniczo od 1 s i jest ograniczony do 60 s', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffMs(n))).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  });
});

describe('OutboxRelay.runOnce', () => {
  it('szczęśliwa ścieżka: publikuje z tym samym id i oznacza published_at', async () => {
    const sent: Array<[string, string]> = [];
    const { store, relay, clock } = setup(async (subject, env) => void sent.push([subject, env.id]));
    store.add('r1', 'evt.task.created', ENV(1));
    const res = await relay.runOnce();
    expect(res).toEqual({ published: 1, retried: 0, dead: 0 });
    expect(sent).toEqual([['evt.task.created', ENV(1).id]]);
    expect(store.get('r1').publishedAt).toBe(clock.nowMs());
    expect((await relay.runOnce()).published).toBe(0);
  });

  it('przetwarza paczkę co najwyżej 50 rekordów w kolejności created_at', async () => {
    const order: string[] = [];
    const { store, relay } = setup(async (_s, env) => void order.push(env.id));
    for (let i = 0; i < 60; i++) store.add(`r${i}`, 'evt.a.b', { ...ENV(1), id: `urn:uuid:${String(i).padStart(8, '0')}-0000-4000-8000-000000000000` }, i);
    const res = await relay.runOnce();
    expect(res.published).toBe(50);
    expect(order[0]).toContain('00000000-0000');
    expect(order).toHaveLength(50);
  });

  it('awaria publikacji: attempts+1, backoff, rekord wraca dopiero po next_attempt_at', async () => {
    let fail = true;
    const { store, relay, clock } = setup(async () => {
      if (fail) throw new Error('nats down');
    });
    store.add('r1', 'evt.a.b', ENV(1));
    expect(await relay.runOnce()).toEqual({ published: 0, retried: 1, dead: 0 });
    expect(store.get('r1').attempts).toBe(1);
    expect(store.get('r1').lastError).toBe('Error');
    expect((await relay.runOnce()).retried).toBe(0);
    clock.advance(999);
    expect((await relay.runOnce()).retried).toBe(0);
    clock.advance(1);
    fail = false;
    expect((await relay.runOnce()).published).toBe(1);
  });

  it('po 5 nieudanych próbach rekord trafia do dlq.outbox i do audytu (bez treści koperty)', async () => {
    const sent: Array<[string, Record<string, unknown>]> = [];
    const { store, relay, clock, audit } = setup(async (subject, env) => {
      sent.push([subject, env as unknown as Record<string, unknown>]);
      if (subject !== OUTBOX_DLQ_SUBJECT) throw new TypeError('boom');
    });
    store.add('r1', 'evt.a.b', ENV(1));
    for (let i = 0; i < 4; i++) {
      await relay.runOnce();
      clock.advance(60_000);
    }
    expect(store.get('r1').deadAt).toBeNull();
    const res = await relay.runOnce();
    expect(res.dead).toBe(1);
    expect(store.get('r1').attempts).toBe(5);
    expect(store.get('r1').deadAt).not.toBeNull();
    const dlq = sent.filter(([s]) => s === OUTBOX_DLQ_SUBJECT);
    expect(dlq).toHaveLength(1);
    expect(dlq[0]![1]['id']).toBe('urn:uuid:r1');
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]!.action).toBe('outbox.dead_lettered');
    expect(audit.entries[0]!.meta).toMatchObject({ outbox_id: 'r1', subject: 'evt.a.b', attempts: 5, error: 'TypeError' });
    expect(JSON.stringify(audit.entries[0])).not.toContain('k-1');
    expect((await relay.runOnce()).dead).toBe(0);
  });

  it('awaria po publikacji, a przed oznaczeniem: ponowna publikacja z tym samym id, dedup po stronie konsumenta', async () => {
    const delivered: string[] = [];
    const { store, relay } = setup(async (_s, env) => void delivered.push(env.id));
    store.add('r1', 'evt.a.b', ENV(1));
    let crash = true;
    const crashing = new OutboxRelay({
      store,
      publish: async (_s, env) => void delivered.push(env.id),
      audit: new FakeAudit(),
      clock: new FakeClock(new Date('2026-12-01T10:00:00Z')),
      afterPublish: async () => {
        if (crash) throw new Error('kill -9');
      },
    });
    await expect(crashing.runOnce()).rejects.toThrow('kill -9');
    expect(store.get('r1').publishedAt).toBeNull();
    crash = false;
    await relay.runOnce();
    expect(delivered).toEqual([ENV(1).id, ENV(1).id]);
    const seen = new Set<string>();
    const handled = delivered.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
    expect(handled).toHaveLength(1);
  });

  it('koperta bez id jest błędem publikacji (nigdy bez Nats-Msg-Id)', async () => {
    const { store, relay } = setup(async () => {});
    store.add('r1', 'evt.a.b', { actor: { kind: 'system', id: 'core' } });
    expect(await relay.runOnce()).toEqual({ published: 0, retried: 1, dead: 0 });
  });
});

describe('OutboxRelay.runLoop', () => {
  it('kończy pętlę po przerwaniu sygnałem', async () => {
    const { relay } = setup(async () => {});
    const ac = new AbortController();
    let sleeps = 0;
    await relay.runLoop(ac.signal, async () => {
      if (++sleeps === 2) ac.abort();
    });
    expect(sleeps).toBe(2);
  });
});
