import { DLQ_INTENT, type AuditSink, type Clock } from '@acos/contracts';
import type { CoreMetrics } from '../metrics/core-metrics.js';

// P1-3: intencja, ktorej konsument nie potrafil przetworzyc po max_deliver, nie moze zniknac bez sladu.
// Nasluch advisory JetStream (MAX_DELIVERIES oraz MSG_TERMINATED z powodem max-redeliveries) -> kopia do strumienia DLQ + metryka + audyt.

export const INTENT_DLQ_SUBJECT = DLQ_INTENT;
export const ADVISORY_PREFIX = '$JS.EVENT.ADVISORY.CONSUMER';

export interface AdvisoryMsg {
  subject: string;
  data: Uint8Array;
}

export interface OriginalMessage {
  subject: string;
  data: Uint8Array;
}

export interface IntentDlqDeps {
  stream: string;
  consumer: string;
  advisories: AsyncIterable<AdvisoryMsg>;
  /** Odczyt oryginalnej wiadomosci ze strumienia po numerze sekwencji (undefined = juz usunieta przez retencje). */
  fetchOriginal(stream: string, seq: number): Promise<OriginalMessage | undefined>;
  /** Publikacja do strumienia DLQ; msgId daje deduplikacje (oba advisory dla tej samej wiadomosci). */
  publish(subject: string, data: Uint8Array, msgId: string): Promise<void>;
  metrics: CoreMetrics;
  audit: AuditSink;
  clock: Clock;
  systemActorId: string;
  logger: { warn(m: string): void; error(m: string): void };
}

export type DlqReason = 'max_deliveries' | 'max_redeliveries';

interface Advisory {
  stream?: unknown;
  consumer?: unknown;
  stream_seq?: unknown;
  deliveries?: unknown;
  reason?: unknown;
}

/** Zwraca powod DLQ dla advisory albo undefined, gdy to inne zdarzenie (np. MSG_TERMINATED z innym powodem, wrong-subject). */
export function classifyAdvisory(subject: string, body: Advisory): DlqReason | undefined {
  if (subject.startsWith(`${ADVISORY_PREFIX}.MAX_DELIVERIES.`)) return 'max_deliveries';
  if (subject.startsWith(`${ADVISORY_PREFIX}.MSG_TERMINATED.`) && body.reason === 'max-redeliveries') return 'max_redeliveries';
  return undefined;
}

// Allowlista meta audytu odrzuca spacje, "@" i dlugie napisy: temat NATS dopuszczamy tylko w bezpiecznej postaci.
const safeMetaToken = (s: string | null): string => (s !== null && s.length <= 200 && /^[A-Za-z0-9._:>*-]+$/.test(s) ? s : 'unknown');

export class IntentDlqForwarder {
  private stopped = false;
  constructor(private readonly d: IntentDlqDeps) {}

  async run(): Promise<void> {
    for await (const m of this.d.advisories) {
      if (this.stopped) break;
      await this.handle(m);
    }
  }

  stop(): void {
    this.stopped = true;
  }

  /** Przetwarza jedno advisory; nigdy nie rzuca (blad liczy metryka i log). */
  async handle(m: AdvisoryMsg): Promise<'forwarded' | 'ignored' | 'error'> {
    let body: Advisory;
    try {
      body = JSON.parse(new TextDecoder().decode(m.data)) as Advisory;
    } catch {
      return 'ignored';
    }
    const reason = classifyAdvisory(m.subject, body);
    if (!reason) return 'ignored';
    if (body.stream !== this.d.stream || body.consumer !== this.d.consumer || typeof body.stream_seq !== 'number') return 'ignored';
    const seq = body.stream_seq;
    try {
      const original = await this.d.fetchOriginal(this.d.stream, seq);
      const payload = {
        stream: this.d.stream,
        consumer: this.d.consumer,
        stream_seq: seq,
        deliveries: typeof body.deliveries === 'number' ? body.deliveries : null,
        reason,
        dead_lettered_at_ms: this.d.clock.nowMs(),
        original_subject: original?.subject ?? null,
        original_missing: original === undefined,
        original: original ? new TextDecoder().decode(original.data) : null,
      };
      await this.d.publish(INTENT_DLQ_SUBJECT, new TextEncoder().encode(JSON.stringify(payload)), `dlq-${this.d.stream}-${this.d.consumer}-${seq}`);
      this.d.metrics.inc('acos_intent_dlq_total', { reason });
      await this.d.audit.append({
        actor: { kind: 'system', id: this.d.systemActorId },
        action: 'policy.intent_dead_lettered',
        meta: { reason_code: reason, count: payload.deliveries ?? 0, subject: safeMetaToken(payload.original_subject), task_id: `${this.d.stream}-${seq}` },
      });
      return 'forwarded';
    } catch (e) {
      this.d.metrics.inc('acos_intent_dlq_errors_total');
      this.d.logger.error(`intent-dlq: nie przekazano seq=${seq}: ${e instanceof Error ? e.message : String(e)}`);
      return 'error';
    }
  }
}
