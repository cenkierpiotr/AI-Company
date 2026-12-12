// Wymaga dzialajacego NATS z JetStream. URL i token jak w bus/redelivery.int.test.ts: NATS_URL, NATS_TOKEN
// (na serwerze testowym kontener acos-w46-nats, zmienne z /root/w56-int.sh). Test P1-3: intencja po max_deliver trafia do DLQ.
// Uzywa produkcyjnego okablowania: IntentConsumer + startIntentDlq (advisory JetStream).
import { AckPolicy, connect, type NatsConnection } from 'nats';
import { FakeClock } from '@acos/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoreMetrics } from '../../src/metrics/index.js';
import { IntentConsumer } from '../../src/policy/intent-consumer.js';
import { startIntentDlq } from '../../src/policy/intent-dlq-wire.js';

const STREAM = 'INTENT';
const DLQ_STREAM = 'DLQ';
const DURABLE = 'policy-dlq-int';
const MAX = 3;

let nc: NatsConnection;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  nc = await connect({ servers: process.env['NATS_URL'] ?? 'nats://127.0.0.1:4222', token: process.env['NATS_TOKEN'] });
  const jsm = await nc.jetstreamManager();
  // Strumienie jak w infra/nats/streams.json (tworzone tylko gdy brak).
  await jsm.streams.add({ name: STREAM, subjects: ['intent.>'] }).catch(() => undefined);
  await jsm.streams.add({ name: DLQ_STREAM, subjects: ['dlq.>'] }).catch(() => undefined);
});
afterAll(async () => {
  const jsm = await nc.jetstreamManager();
  await jsm.consumers.delete(STREAM, DURABLE).catch(() => undefined);
  await nc.drain();
});

describe('intent DLQ po max_deliver (int, prawdziwy JetStream)', () => {
  it('intencja, ktorej silnik zawsze rzuca, laduje w DLQ z oryginalem, metryka i audyt, bez dalszych dostarczen', async () => {
    const js = nc.jetstream();
    const jsm = await nc.jetstreamManager();
    const id = 'urn:uuid:44444444-4444-4444-8444-444444444444';
    const subject = 'intent.dlqint.run';
    const dlqBefore = (await jsm.streams.info(DLQ_STREAM)).state.messages;

    await jsm.consumers.delete(STREAM, DURABLE).catch(() => undefined);
    // Krotki ack_wait i max_deliver na potrzeby testu; konsument jak w createNatsIntentSource.
    await jsm.consumers.add(STREAM, {
      durable_name: DURABLE,
      ack_policy: AckPolicy.Explicit,
      filter_subject: subject,
      max_deliver: MAX,
      ack_wait: 1_000_000_000,
    });

    const metrics = new CoreMetrics();
    const audits: unknown[] = [];
    const stopDlq = await startIntentDlq({
      nc,
      env: {},
      metrics,
      audit: { append: async (e: unknown) => void audits.push(e) } as never,
      clock: new FakeClock(new Date('2026-12-07T10:00:00Z')),
      systemActorId: '00000000-0000-4000-8000-000000000001',
      logger: { warn: () => undefined, error: () => undefined },
      stream: STREAM,
      consumer: DURABLE,
    });
    expect(stopDlq).toBeDefined();

    const consumerApi = await js.consumers.get(STREAM, DURABLE);
    let current: { stop(): unknown } | undefined;
    let attempts = 0;
    const consumer = new IntentConsumer({
      source: {
        messages: () =>
          (async function* () {
            const inner = await consumerApi.consume();
            current = inner;
            for await (const m of inner) {
              yield {
                subject: m.subject,
                data: m.data,
                redeliveryCount: m.info.redeliveryCount,
                ack: () => m.ack(),
                nak: (d?: number) => m.nak(d),
                term: (r?: string) => m.term(r),
              };
            }
          })(),
        stop: async () => {
          await current?.stop();
        },
      },
      engine: {
        decide: async () => {
          attempts++;
          throw new Error('boom');
        },
      },
      logger: { warn: () => undefined, error: () => undefined },
      maxRedeliveries: MAX,
      retryDelayMs: 100,
    });
    const done = consumer.run();

    await js.publish(subject, new TextEncoder().encode(
        JSON.stringify({
          id, instance: 'acme', spec_version: '1.0', schema_version: '1.0.0', type: 'crm.lead.created', source: 'webhook:x',
          actor: { kind: 'agent', id: 'a1' }, intent_id: 'urn:uuid:55555555-5555-4555-8555-555555555555', causation_depth: 0,
          correlation_id: 'urn:uuid:66666666-6666-4666-8666-666666666666', causation_id: 'urn:uuid:77777777-7777-4777-8777-777777777777',
          idempotency_key: 'k-dlq-int', ts: '2026-12-07T10:00:00Z', taint: { sources: [] }, payload: {},
        }),
      ));

    const deadline = Date.now() + 30_000;
    let dlqCount = dlqBefore;
    while (Date.now() < deadline && dlqCount === dlqBefore) {
      await sleep(250);
      dlqCount = (await jsm.streams.info(DLQ_STREAM)).state.messages;
    }
    await sleep(2_500); // ewentualne niechciane ponowne dostarczenia (ack_wait 1 s)
    consumer.stop();
    await done.catch(() => undefined);
    await stopDlq?.();

    // Deduplikacja po msgID: oba advisory (MAX_DELIVERIES i MSG_TERMINATED) daja jeden wpis.
    expect((await jsm.streams.info(DLQ_STREAM)).state.messages).toBe(dlqBefore + 1);
    // nats.js liczy info.redeliveryCount od 1, wiec konsument robi term('max-redeliveries') o jedno dostarczenie wczesniej niz max_deliver.
    expect(attempts).toBe(MAX - 1);
    const last = await jsm.streams.getMessage(DLQ_STREAM, { last_by_subj: 'dlq.intent' });
    const body = JSON.parse(new TextDecoder().decode(last.data)) as { original_subject: string; original: string; original_missing: boolean };
    expect(body.original_subject).toBe(subject);
    expect(body.original_missing).toBe(false);
    expect((JSON.parse(body.original) as { id: string }).id).toBe(id);
    expect(metrics.get('acos_intent_dlq_total')).toBeGreaterThanOrEqual(1);
    expect(audits.length).toBeGreaterThanOrEqual(1);
    const info = await jsm.consumers.info(STREAM, DURABLE);
    expect(info.num_ack_pending).toBe(0);
    expect(info.num_pending).toBe(0);
  });
});
