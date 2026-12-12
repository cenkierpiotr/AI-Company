// Wymaga dzialajacego NATS z JetStream.
import { AckPolicy, connect, type NatsConnection } from 'nats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IdempotencyGuard } from '../../src/bus/guard.js';
import { publishEnvelope } from '../../src/bus/nats.js';

let nc: NatsConnection;
beforeAll(async () => {
  nc = await connect({ servers: process.env['NATS_URL'] ?? 'nats://127.0.0.1:4222', token: process.env['NATS_TOKEN'] });
});
afterAll(async () => nc.drain());

describe('redelivery (int)', () => {
  it('konsument z idempotency_key nie przetwarza dwa razy tej samej wiadomosci', async () => {
    const js = nc.jetstream();
    const jsm = await nc.jetstreamManager();
    await jsm.streams.add({ name: 'INTENT_T', subjects: ['intent.redelivery.>'] }).catch(() => undefined);
    const stream = await jsm.streams.find('intent.redelivery.x');
    const env = {
      id: 'urn:uuid:33333333-3333-4333-8333-333333333333',
      actor: { kind: 'agent' as const, id: 'a1' },
      idempotency_key: 'k-redelivery',
    };
    await publishEnvelope(js, 'intent.redelivery.run', env, async () => {});
    await jsm.consumers.add(stream, { durable_name: 'c1', ack_policy: AckPolicy.Explicit, ack_wait: 1_000_000_000 });
    const c = await js.consumers.get(stream, 'c1');
    const guard = new IdempotencyGuard();
    let handled = 0;
    const m1 = await c.next({ expires: 3000 });
    await guard.once('k-redelivery', async () => void handled++);
    // brak ack => redelivery po ack_wait
    void m1;
    const m2 = await c.next({ expires: 5000 });
    await guard.once('k-redelivery', async () => void handled++);
    m2?.ack();
    expect(handled).toBe(1);
  });
});
