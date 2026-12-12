import { AckPolicy, type JetStreamClient, type JetStreamManager } from 'nats';
import { INTENT_FILTER_SUBJECT, parseEnvelope, parseSubject, type Envelope } from '@acos/contracts';
import type { InternalSendDecision } from '../internal-comm/router.js';
import type { PolicyDecision } from './engine.js';

// Strukturalne interfejsy: w testach fake'i, w produkcji adapter NATS JetStream.
export interface IntentMsg {
  subject: string;
  data: Uint8Array;
  redeliveryCount: number;
  ack(): void;
  nak(delayMs?: number): void;
  term(reason?: string): void;
}

export interface IntentSource {
  messages(): AsyncIterable<IntentMsg>;
  stop(): Promise<void>;
}

// Konsument nie publikuje niczego: cmd.* produkuje wylacznie policy-engine,
// a szkice trafiaja do inboxu wewnatrz silnika (w M0 nie ma trybu execute).
export interface EngineLike {
  decide(env: Envelope): Promise<PolicyDecision | InternalSendDecision>;
}

export interface IntentLogger {
  warn(msg: string): void;
  error(msg: string): void;
}

export interface IntentConsumerOpts {
  source: IntentSource;
  engine: EngineLike;
  logger: IntentLogger;
  maxRedeliveries?: number;
  retryDelayMs?: number;
}

const MAX_FINISHED_IDS = 10_000;

export class IntentConsumer {
  private readonly source: IntentSource;
  private readonly engine: EngineLike;
  private readonly logger: IntentLogger;
  private readonly maxRedeliveries: number;
  private readonly retryDelayMs: number;
  private stopped = false;
  private readonly finishedIds = new Map<string, true>();
  private readonly inFlightIds = new Set<string>();

  constructor(opts: IntentConsumerOpts) {
    this.source = opts.source;
    this.engine = opts.engine;
    this.logger = opts.logger;
    this.maxRedeliveries = opts.maxRedeliveries ?? 5;
    this.retryDelayMs = opts.retryDelayMs ?? 5_000;
  }

  async run(): Promise<void> {
    this.stopped = false;
    try {
      for await (const msg of this.source.messages()) {
        if (this.stopped) break;
        await this.handleMessage(msg);
      }
    } finally {
      await this.source.stop();
    }
  }

  stop(): void {
    this.stopped = true;
    void this.source.stop().catch(() => undefined);
  }

  private async handleMessage(msg: IntentMsg): Promise<void> {
    try {
      if (parseSubject(msg.subject)?.kind !== 'intent') {
        this.logger.warn(`intent-consumer: temat spoza intent.*: ${msg.subject}`);
        msg.term('wrong-subject');
        return;
      }
      let env: Envelope;
      try {
        env = parseEnvelope(JSON.parse(new TextDecoder().decode(msg.data)));
      } catch (e) {
        this.logger.warn(`intent-consumer: nieprawidlowa koperta na ${msg.subject}: ${String(e)}`);
        msg.term('invalid-envelope');
        return;
      }
      const id = env.id;
      if (this.finishedIds.has(id) || this.inFlightIds.has(id)) {
        msg.ack();
        return;
      }
      this.inFlightIds.add(id);
      try {
        // Drafted i rejected (w tym duplicate) to wynik ostateczny: ack po przetworzeniu.
        await this.engine.decide(env);
        msg.ack();
        this.remember(id);
      } catch (err) {
        if (msg.redeliveryCount + 1 >= this.maxRedeliveries) {
          this.logger.error(`intent-consumer: limit ponowien dla ${id}: ${String(err)}`);
          msg.term('max-redeliveries');
        } else {
          msg.nak(this.retryDelayMs);
        }
      } finally {
        this.inFlightIds.delete(id);
      }
    } catch (err) {
      this.logger.error(`intent-consumer: blad handlera: ${String(err)}`);
    }
  }

  private remember(id: string): void {
    this.finishedIds.set(id, true);
    if (this.finishedIds.size > MAX_FINISHED_IDS) {
      const oldest = this.finishedIds.keys().next().value;
      if (oldest !== undefined) this.finishedIds.delete(oldest);
    }
  }
}

export interface NatsIntentSourceOpts {
  stream?: string;
  durable?: string;
}

// Durable consumer (explicit ack, filtr intent.>) tworzony idempotentnie.
export async function createNatsIntentSource(
  js: JetStreamClient,
  jsm: JetStreamManager,
  opts: NatsIntentSourceOpts = {},
): Promise<IntentSource> {
  const stream = opts.stream ?? 'INTENT';
  const durable = opts.durable ?? 'policy-engine';
  await jsm.consumers.add(stream, {
    durable_name: durable,
    ack_policy: AckPolicy.Explicit,
    filter_subject: INTENT_FILTER_SUBJECT,
    max_deliver: 5,
    ack_wait: 30_000_000_000,
  });
  const consumer = await js.consumers.get(stream, durable);
  let current: { stop(): unknown } | undefined;
  return {
    messages(): AsyncIterable<IntentMsg> {
      return (async function* (): AsyncGenerator<IntentMsg> {
        const inner = await consumer.consume();
        current = inner;
        for await (const m of inner) {
          yield {
            subject: m.subject,
            data: m.data,
            redeliveryCount: m.info.redeliveryCount,
            ack: () => m.ack(),
            nak: (delayMs?: number) => m.nak(delayMs),
            term: (reason?: string) => m.term(reason),
          };
        }
      })();
    },
    async stop(): Promise<void> {
      await current?.stop();
    },
  };
}
