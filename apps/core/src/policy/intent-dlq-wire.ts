import type { AuditSink, Clock } from '@acos/contracts';
import type { NatsConnection } from 'nats';
import type { CoreMetrics } from '../metrics/core-metrics.js';
import { ADVISORY_PREFIX, IntentDlqForwarder, type AdvisoryMsg } from './intent-dlq.js';

type Env = Record<string, string | undefined>;

/** Domyslnie WLACZONE (tylko dopisuje do istniejacego strumienia DLQ); wylacznik: ACOS_INTENT_DLQ=0. */
export const isIntentDlqEnabled = (env: Env): boolean => env['ACOS_INTENT_DLQ'] !== '0';

export interface IntentDlqWiring {
  nc: NatsConnection;
  env: Env;
  metrics: CoreMetrics;
  audit: AuditSink;
  clock: Clock;
  systemActorId: string;
  logger: { warn(m: string): void; error(m: string): void };
  stream?: string;
  consumer?: string;
}

/** Podpina nasluch advisory konsumenta intencji i uruchamia forwarder w tle; zwraca stop() albo undefined gdy wylaczone. */
export async function startIntentDlq(w: IntentDlqWiring): Promise<(() => Promise<void>) | undefined> {
  if (!isIntentDlqEnabled(w.env)) return undefined;
  const stream = w.stream ?? 'INTENT';
  const consumer = w.consumer ?? 'policy-engine';
  const jsm = await w.nc.jetstreamManager();
  const js = w.nc.jetstream();
  const subs = [`${ADVISORY_PREFIX}.MAX_DELIVERIES.${stream}.${consumer}`, `${ADVISORY_PREFIX}.MSG_TERMINATED.${stream}.${consumer}`].map((s) => w.nc.subscribe(s));
  async function* merged(): AsyncGenerator<AdvisoryMsg> {
    const queue: AdvisoryMsg[] = [];
    let wake: (() => void) | undefined;
    let open = subs.length;
    for (const sub of subs) {
      void (async () => {
        for await (const m of sub) {
          queue.push({ subject: m.subject, data: m.data });
          wake?.();
        }
        open -= 1;
        wake?.();
      })();
    }
    while (open > 0 || queue.length > 0) {
      const next = queue.shift();
      if (next) yield next;
      else await new Promise<void>((r) => (wake = r));
    }
  }
  const fwd = new IntentDlqForwarder({
    stream,
    consumer,
    advisories: merged(),
    fetchOriginal: async (st, seq) => {
      try {
        const m = await jsm.streams.getMessage(st, { seq });
        return m ? { subject: m.subject, data: m.data } : undefined;
      } catch {
        return undefined; // wiadomosc usunieta przez retencje: DLQ dostaje wpis z original_missing=true
      }
    },
    publish: async (subject, data, msgId) => {
      await js.publish(subject, data, { msgID: msgId });
    },
    metrics: w.metrics,
    audit: w.audit,
    clock: w.clock,
    systemActorId: w.systemActorId,
    logger: w.logger,
  });
  void fwd.run().catch((e: unknown) => w.logger.error(`intent-dlq: ${e instanceof Error ? e.message : String(e)}`));
  return async () => {
    fwd.stop();
    for (const s of subs) s.unsubscribe();
  };
}
