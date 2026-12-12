// Wymaga dzialajacego NATS z JetStream (profil compose `test`, NATS_URL, NATS_TOKEN).
import { connect, type NatsConnection } from 'nats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guardPublish } from '../../src/bus/guard.js';
import { publishEnvelope } from '../../src/bus/nats.js';

let nc: NatsConnection;
beforeAll(async () => {
  nc = await connect({ servers: process.env['NATS_URL'] ?? 'nats://127.0.0.1:4222', token: process.env['NATS_TOKEN'] });
});
afterAll(async () => nc.drain());

describe('walidacja intencji (int)', () => {
  it('cmd.payments.create od agenta jest odrzucone i trafia do audytu', async () => {
    const audit: Array<Record<string, unknown>> = [];
    const env = {
      id: 'urn:uuid:22222222-2222-4222-8222-222222222222',
      actor: { kind: 'agent' as const, id: 'a1' },
      idempotency_key: 'k-int-1',
    };
    const r = await publishEnvelope(nc.jetstream(), 'cmd.payments.create', env, async (e) => void audit.push(e));
    expect(r.ok).toBe(false);
    expect(audit[0]).toMatchObject({ action: 'bus.publish_rejected' });
    expect((await guardPublish('cmd.payments.create', env, async () => {})).ok).toBe(false);
  });
});
