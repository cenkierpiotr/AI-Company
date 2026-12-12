import type { ActorKind, AuditSink, Clock } from '@acos/contracts';
import type { PublishableEnvelope } from '../bus/guard.js';
import type { OutboxRow, OutboxStore, OutboxTx } from './store.js';

export const OUTBOX_DLQ_SUBJECT = 'dlq.outbox';
export const OUTBOX_BATCH_SIZE = 50;
export const OUTBOX_MAX_ATTEMPTS = 5;
export const OUTBOX_BACKOFF_BASE_MS = 1_000;
export const OUTBOX_BACKOFF_MAX_MS = 60_000;
// Stały identyfikator aktora systemowego relaya (UUID wymagany przez audyt).
export const OUTBOX_RELAY_ACTOR_ID = '00000000-0000-4000-8000-000000000012';

// Backoff wykładniczy: 1 s, 2 s, 4 s ... do 60 s (attempt liczone od 1).
export function backoffMs(attempt: number, base = OUTBOX_BACKOFF_BASE_MS, max = OUTBOX_BACKOFF_MAX_MS): number {
  return Math.min(max, base * 2 ** Math.max(0, attempt - 1));
}

// Publikacja musi rzucić wyjątek przy niepowodzeniu (także gdy walidacja tematu odrzuci wiadomość).
export type RelayPublish = (subject: string, envelope: PublishableEnvelope) => Promise<void>;

export interface OutboxRelayDeps {
  store: OutboxStore;
  publish: RelayPublish;
  audit: AuditSink;
  clock: Clock;
  batchSize?: number;
  maxAttempts?: number;
  pollIntervalMs?: number;
  // Wstrzyknięcie awarii w testach: wywoływane po udanej publikacji, przed oznaczeniem rekordu.
  afterPublish?: (row: OutboxRow) => Promise<void>;
}

export interface RelayResult {
  published: number;
  retried: number;
  dead: number;
}

function toPublishable(row: OutboxRow): PublishableEnvelope {
  const e = row.envelope as { id?: unknown; actor?: { kind?: unknown; id?: unknown }; idempotency_key?: unknown };
  if (typeof e.id !== 'string' || e.id.length === 0) throw new TypeError('Koperta w outboxie bez id (Nats-Msg-Id)');
  return {
    id: e.id,
    actor: { kind: (e.actor?.kind ?? 'system') as ActorKind, id: String(e.actor?.id ?? 'unknown') },
    idempotency_key: String(e.idempotency_key ?? e.id),
  };
}

// Relay outboxa: at-least-once (publikacja, potem oznaczenie w tej samej transakcji z blokadą).
// Awaria między publikacją a COMMIT daje ponowną publikację z tym samym id; deduplikuje
// JetStream (Nats-Msg-Id, okno 2 min) oraz konsument (idempotency_key).
export class OutboxRelay {
  constructor(private readonly deps: OutboxRelayDeps) {}

  async runOnce(): Promise<RelayResult> {
    const { store, publish, clock } = this.deps;
    const maxAttempts = this.deps.maxAttempts ?? OUTBOX_MAX_ATTEMPTS;
    const now = clock.now();
    const result: RelayResult = { published: 0, retried: 0, dead: 0 };

    await store.withBatch(now, this.deps.batchSize ?? OUTBOX_BATCH_SIZE, async (rows, tx) => {
      for (const row of rows) {
        let failure: unknown;
        try {
          await publish(row.subject, toPublishable(row));
        } catch (e) {
          failure = e ?? new Error('UnknownError');
        }
        if (failure === undefined) {
          // Wyjątek z afterPublish celowo przerywa transakcję (symulacja zabicia procesu).
          await this.deps.afterPublish?.(row);
          await tx.markPublished(row.id, clock.now());
          result.published++;
        } else {
          const e = failure;
          const errorName = e instanceof Error ? e.name : 'UnknownError';
          const attempts = row.attempts + 1;
          if (attempts >= maxAttempts) {
            await this.deadLetter(row, attempts, errorName, tx);
            result.dead++;
          } else {
            await tx.markFailed(row.id, attempts, new Date(clock.nowMs() + backoffMs(attempts)), errorName);
            result.retried++;
          }
        }
      }
    });
    return result;
  }

  private async deadLetter(row: OutboxRow, attempts: number, errorName: string, tx: OutboxTx): Promise<void> {
    const { publish, audit, clock } = this.deps;
    // Koperta DLQ ma stałe id wynikające z id rekordu, więc ponowienie jest deduplikowane.
    await publish(OUTBOX_DLQ_SUBJECT, {
      id: `urn:uuid:${row.id}`,
      actor: { kind: 'system', id: 'outbox-relay' },
      idempotency_key: `dlq:${row.id}`,
      original_subject: row.subject,
      original_envelope: row.envelope,
      attempts,
      error: errorName,
    } as PublishableEnvelope);
    await tx.markDead(row.id, attempts, clock.now(), errorName);
    // Audyt: tylko metadane (bez koperty, która może nieść dane osobowe).
    await audit.append({
      actor: { kind: 'system', id: OUTBOX_RELAY_ACTOR_ID },
      action: 'outbox.dead_lettered',
      meta: { outbox_id: row.id, subject: row.subject, attempts, error: errorName },
    });
  }

  // Pętla: kolejna paczka od razu, gdy była praca; w przeciwnym razie uśpienie. Kończy po abort.
  async runLoop(signal: AbortSignal, sleep: (ms: number) => Promise<void>): Promise<void> {
    const poll = this.deps.pollIntervalMs ?? 1_000;
    while (!signal.aborted) {
      let worked = false;
      try {
        const r = await this.runOnce();
        worked = r.published + r.retried + r.dead > 0;
      } catch {
        // Awaria transakcji lub bazy: rekordy zostają niepublikowane, próba przy następnym obrocie.
      }
      if (signal.aborted) break;
      if (!worked) await sleep(poll);
    }
  }
}
