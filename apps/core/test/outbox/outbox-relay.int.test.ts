// Wymaga postgres-test (ACOS_TEST_DATABASE_URL) i NATS z JetStream (NATS_URL).
import { PgAuditSink } from '../../src/audit/append.js';
import { AckPolicy, connect, type NatsConnection } from 'nats';
import pg from 'pg';
import { FakeClock } from '@acos/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { publishEnvelope } from '../../src/bus/nats.js';
import { IdempotencyGuard } from '../../src/bus/guard.js';
import { OutboxRelay, OUTBOX_DLQ_SUBJECT } from '../../src/outbox/relay.js';
import { PgOutboxStore } from '../../src/outbox/store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let nc: NatsConnection;
let db: TestDb;
let pool: pg.Pool;
let evtStream = 'EVT_OB';
let dlqStream = 'DLQ_OB';
const clock = new FakeClock(new Date('2099-01-01T00:00:00Z'));
const noopAudit = { append: async () => {} };
void PgAuditSink;

const env = (n: number) => ({
  id: `urn:uuid:aaaaaaaa-0000-4000-8000-00000000000${n}`,
  actor: { kind: 'system' as const, id: 'core' },
  idempotency_key: `ob-${n}`,
});

beforeAll(async () => {
  nc = await connect({ servers: process.env['NATS_URL'] ?? 'nats://127.0.0.1:4222', token: process.env['NATS_TOKEN'] });
  db = await createTestDb('outbox-relay.int', true);
  pool = new pg.Pool({ connectionString: db.url });
  const jsm = await nc.jetstreamManager();
  await jsm.streams.add({ name: 'EVT_OB', subjects: ['evt.outbox.>'], duplicate_window: 120_000_000_000 }).catch(() => undefined);
  await jsm.streams.add({ name: 'DLQ_OB', subjects: ['dlq.outbox'] }).catch(() => undefined);
  // Gdy istnieja strumienie z infra/nats (evt.>, dlq.>), wlasne kolidowalyby: uzywamy tego, ktory przechwytuje subject.
  evtStream = await jsm.streams.find('evt.outbox.crash');
  dlqStream = await jsm.streams.find('dlq.outbox');
});
afterAll(async () => {
  await pool.end();
  await db.drop();
  await nc.drain();
});

const insert = (n: number, subject: string) =>
  pool.query('INSERT INTO outbox (id, subject, envelope) VALUES (gen_random_uuid(), $1, $2::jsonb)', [subject, JSON.stringify(env(n))]);

describe('outbox relay (int)', () => {
  it('szczęśliwa ścieżka: rekord opublikowany i oznaczony published_at', async () => {
    const js = nc.jetstream();
    await insert(1, 'evt.outbox.happy');
    const relay = new OutboxRelay({
      store: new PgOutboxStore(pool),
      publish: async (s, e) => {
        const r = await publishEnvelope(js, s, e, noopAudit.append);
        if (!r.ok) throw new Error(r.reason);
      },
      audit: noopAudit,
      clock,
    });
    expect((await relay.runOnce()).published).toBe(1);
    const { rows } = await pool.query("SELECT published_at FROM outbox WHERE subject = 'evt.outbox.happy'");
    expect(rows[0].published_at).not.toBeNull();
  });

  it('awaria między publikacją a oznaczeniem: druga publikacja, dedup JetStream i konsumenta', async () => {
    const js = nc.jetstream();
    const jsm = await nc.jetstreamManager();
    await insert(2, 'evt.outbox.crash');
    const publish = async (s: string, e: Parameters<typeof publishEnvelope>[2]) => {
      const r = await publishEnvelope(js, s, e, noopAudit.append);
      if (!r.ok) throw new Error(r.reason);
    };
    const crashing = new OutboxRelay({
      store: new PgOutboxStore(pool), publish, audit: noopAudit, clock,
      afterPublish: async () => { throw new Error('kill -9'); },
    });
    await expect(crashing.runOnce()).rejects.toThrow('kill -9');
    const healthy = new OutboxRelay({ store: new PgOutboxStore(pool), publish, audit: noopAudit, clock });
    expect((await healthy.runOnce()).published).toBe(1);
    await jsm.consumers.add(evtStream, { durable_name: 'c-crash', ack_policy: AckPolicy.Explicit, filter_subject: 'evt.outbox.crash' });
    const c = await js.consumers.get(evtStream, 'c-crash');
    const guard = new IdempotencyGuard();
    let handled = 0;
    for (let i = 0; i < 3; i++) {
      const m = await c.next({ expires: 1500 });
      if (!m) break;
      const e = m.json<{ idempotency_key: string }>();
      await guard.once(e.idempotency_key, async () => void handled++);
      m.ack();
    }
    expect(handled).toBe(1);
  });

  it('po 5 nieudanych próbach rekord trafia do dlq.outbox i do audytu', async () => {
    const js = nc.jetstream();
    await insert(3, 'evt.outbox.fail');
    const audited: unknown[] = [];
    const relay = new OutboxRelay({
      store: new PgOutboxStore(pool),
      publish: async (s, e) => {
        if (s !== OUTBOX_DLQ_SUBJECT) throw new Error('nats down');
        const r = await publishEnvelope(js, s, e, noopAudit.append);
        if (!r.ok) throw new Error(r.reason);
      },
      audit: { append: async (e) => void audited.push(e) },
      clock,
    });
    for (let i = 0; i < 5; i++) {
      await relay.runOnce();
      clock.advance(60_000);
    }
    const { rows } = await pool.query("SELECT attempts, dead_at FROM outbox WHERE subject = 'evt.outbox.fail'");
    expect(rows[0].attempts).toBe(5);
    expect(rows[0].dead_at).not.toBeNull();
    expect(audited).toHaveLength(1);
    const jsm = await nc.jetstreamManager();
    expect((await jsm.streams.info(dlqStream)).state.messages).toBeGreaterThanOrEqual(1);
  });
});
