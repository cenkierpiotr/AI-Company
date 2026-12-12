import { AckPolicy, type JetStreamClient, type JetStreamManager } from 'nats';
import { EVT_FILTER_SUBJECT, EVT_TASK_STEP, parseEnvelope, parseSubject, type Envelope } from '@acos/contracts';
import type { HandleResult } from './engine.js';

// Konsument zdarzen domenowych evt.* (luka 2 z audytu 07.12): kazde poprawne zdarzenie trafia do
// ProcessEngine.handle, ktory tworzy instancje procesu (WorkflowRuntime dla definicji grafowych).
// Strukturalne interfejsy: w testach fake'i, w produkcji adapter NATS JetStream.

export interface EventMsg {
  subject: string;
  data: Uint8Array;
  redeliveryCount: number;
  ack(): void;
  nak(delayMs?: number): void;
  term(reason?: string): void;
}

export interface EventSource {
  messages(): AsyncIterable<EventMsg>;
  stop(): Promise<void>;
}

export interface EventHandlerLike {
  handle(env: Envelope): Promise<HandleResult>;
}

export interface EventLogger {
  warn(msg: string): void;
  error(msg: string): void;
}

export interface ProcessEventConsumerOpts {
  source: EventSource;
  engine: EventHandlerLike;
  logger: EventLogger;
  /** Dodatkowe reakcje domenowe na zdarzenie (np. plaster sprzedaz -> gotowka); bledy ida przez ponowienie jak w silniku. */
  onEvent?: (env: Envelope) => Promise<void>;
  maxRedeliveries?: number;
  retryDelayMs?: number;
}

/** Tematy evt.*, ktore nie sa kopertami domenowymi (kroki zadan agentow). */
const NON_DOMAIN_SUBJECTS: ReadonlySet<string> = new Set([EVT_TASK_STEP]);

export class ProcessEventConsumer {
  private stopped = false;
  private readonly maxRedeliveries: number;
  private readonly retryDelayMs: number;

  constructor(private readonly o: ProcessEventConsumerOpts) {
    this.maxRedeliveries = o.maxRedeliveries ?? 5;
    this.retryDelayMs = o.retryDelayMs ?? 5_000;
  }

  async run(): Promise<void> {
    this.stopped = false;
    try {
      for await (const msg of this.o.source.messages()) {
        if (this.stopped) break;
        await this.handleMessage(msg);
      }
    } finally {
      await this.o.source.stop();
    }
  }

  stop(): void {
    this.stopped = true;
    void this.o.source.stop().catch(() => undefined);
  }

  /** Jedna wiadomosc: ack po przetworzeniu, nak przy bledzie przejsciowym, term przy trwale blednej kopercie. */
  async handleMessage(msg: EventMsg): Promise<void> {
    try {
      if (parseSubject(msg.subject)?.kind !== 'evt') {
        this.o.logger.warn(`process-consumer: temat spoza evt.*: ${msg.subject}`);
        msg.term('wrong-subject');
        return;
      }
      if (NON_DOMAIN_SUBJECTS.has(msg.subject)) {
        msg.ack();
        return;
      }
      let env: Envelope;
      try {
        env = parseEnvelope(JSON.parse(new TextDecoder().decode(msg.data)));
      } catch (e) {
        this.o.logger.warn(`process-consumer: nieprawidlowa koperta na ${msg.subject}: ${String(e)}`);
        msg.term('invalid-envelope');
        return;
      }
      try {
        await this.o.engine.handle(env);
        if (this.o.onEvent) await this.o.onEvent(env);
        msg.ack();
      } catch (err) {
        if (msg.redeliveryCount + 1 >= this.maxRedeliveries) {
          this.o.logger.error(`process-consumer: limit ponowien dla ${env.id}: ${String(err)}`);
          msg.term('max-redeliveries');
        } else {
          msg.nak(this.retryDelayMs);
        }
      }
    } catch (err) {
      this.o.logger.error(`process-consumer: blad handlera: ${String(err)}`);
    }
  }
}

export interface NatsEventSourceOpts {
  stream?: string;
  durable?: string;
  filter?: string;
}

/** Durable consumer (explicit ack, filtr evt.>) tworzony idempotentnie. */
export async function createNatsEventSource(js: JetStreamClient, jsm: JetStreamManager, opts: NatsEventSourceOpts = {}): Promise<EventSource> {
  const stream = opts.stream ?? 'EVT';
  const durable = opts.durable ?? 'process-engine';
  await jsm.consumers.add(stream, {
    durable_name: durable,
    ack_policy: AckPolicy.Explicit,
    filter_subject: opts.filter ?? EVT_FILTER_SUBJECT,
    max_deliver: 5,
    ack_wait: 30_000_000_000,
  });
  const consumer = await js.consumers.get(stream, durable);
  let current: { stop(): unknown } | undefined;
  return {
    messages(): AsyncIterable<EventMsg> {
      return (async function* (): AsyncGenerator<EventMsg> {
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
