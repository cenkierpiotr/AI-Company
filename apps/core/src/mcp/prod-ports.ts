import type { AuditSink, Envelope } from '@acos/contracts';
import type { JetStreamClient } from 'nats';
import type { ApprovalPort, EnvelopePublisher, KpiSink, PublishOutcome } from './tools.js';
import type { TaskQueryDb } from './task-ownership.js';

/** Publikacja kopert (evt.task.step, intent.*) na NATS JetStream; msgID = klucz idempotencji (deduplikacja po stronie strumienia). */
export class NatsEnvelopePublisher implements EnvelopePublisher {
  constructor(private readonly js: Pick<JetStreamClient, 'publish'>) {}
  async publish(subject: string, envelope: Envelope): Promise<PublishOutcome> {
    try {
      await this.js.publish(subject, new TextEncoder().encode(JSON.stringify(envelope)), { msgID: envelope.idempotency_key });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e instanceof Error ? e.message : String(e) };
    }
  }
}

/** Prosba o zatwierdzenie: pozycja inboxu (approvals) dla istniejacej intencji; bez intent_id odmowa (approvals.intent_id NOT NULL). */
export class PgApprovalPort implements ApprovalPort {
  constructor(private readonly db: TaskQueryDb) {}
  async request(r: { agentId: string; taskId: string; reason: string; intentId?: string }): Promise<{ approvalId: string }> {
    if (!r.intentId) throw new Error('request_approval wymaga intent_id istniejacej intencji');
    const res = await this.db.query(
      `INSERT INTO approvals (intent_id, task_id, zone, preview) VALUES ($1, $2, 'attention', jsonb_build_object('reason', $3::text))
       ON CONFLICT (intent_id) DO UPDATE SET task_id = COALESCE(approvals.task_id, EXCLUDED.task_id) RETURNING id`,
      [r.intentId, r.taskId, r.reason],
    );
    return { approvalId: String(res.rows[0]?.['id']) };
  }
}

/** Metryki KPI agenta trafiaja do lancucha audytu (brak osobnej tabeli); meta bez PII: tylko identyfikatory, nazwa metryki i wartosc. */
export class AuditKpiSink implements KpiSink {
  constructor(private readonly audit: AuditSink) {}
  async record(m: { agentId: string; taskId: string; metric: string; value: number; unit: string; ts: Date }): Promise<void> {
    await this.audit.append({
      actor: { kind: 'agent', id: m.agentId },
      action: 'agent.kpi_metric',
      meta: { agent_id: m.agentId, task_id: m.taskId, kind: m.metric, count: m.value },
    });
  }
}
