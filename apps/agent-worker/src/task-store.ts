import type { Pool } from 'pg';
import type { TaskStore, WorkerTask } from './types.js';

interface Row {
  id: string;
  instance_id: string;
  agent_id: string;
  type: string;
  payload: Record<string, unknown>;
  taint: 'untrusted' | 'internal' | 'trusted';
  available_at: Date;
  attempts: number;
}

/** Kolejka zadań w Postgresie; pobieranie przez FOR UPDATE SKIP LOCKED (bezpieczne dla wielu workerów). */
export class PgTaskStore implements TaskStore {
  constructor(
    private readonly pool: Pool,
    private readonly agentId: string,
    private readonly leaseMs = 300_000,
  ) {}

  async claimNext(now: Date): Promise<WorkerTask | null> {
    const r = await this.pool.query<Row>(
      `UPDATE tasks SET state = 'running', attempts = attempts + 1, locked_until = $2::timestamptz + make_interval(secs => $3::double precision)
       WHERE id = (
         SELECT id FROM tasks
         WHERE state = 'queued' AND agent_id = $1 AND available_at <= $2
           -- P1-F: kill switch na logicznego agenta (payload.assigned_agent_id) zatrzymuje tez zadania w puli serwisowej
           AND NOT EXISTS (
             SELECT 1 FROM kill_switches k
             WHERE k.released_at IS NULL AND k.scope = 'agent' AND lower(btrim(k.target_id)) = lower(btrim(tasks.payload->>'assigned_agent_id')))
         ORDER BY available_at, id
         FOR UPDATE SKIP LOCKED
         LIMIT 1)
       RETURNING id, instance_id, agent_id, type, payload, taint, available_at, attempts`,
      [this.agentId, now, this.leaseMs / 1000],
    );
    const t = r.rows[0];
    if (!t) return null;
    return {
      id: t.id,
      instanceId: t.instance_id,
      agentId: t.agent_id,
      type: t.type,
      payload: t.payload,
      taint: t.taint,
      availableAt: new Date(t.available_at),
      attempts: t.attempts,
    };
  }

  async deferQueued(until: Date): Promise<number> {
    const r = await this.pool.query(
      `UPDATE tasks SET available_at = $2
       WHERE state = 'queued' AND agent_id = $1 AND available_at < $2`,
      [this.agentId, until],
    );
    return r.rowCount ?? 0;
  }

  async reclaimExpired(now: Date, maxAttempts: number): Promise<number> {
    const r = await this.pool.query(
      `UPDATE tasks SET
         state = CASE WHEN attempts >= $3 THEN 'failed' ELSE 'queued' END,
         locked_until = NULL,
         runtime_failure = CASE WHEN attempts >= $3 THEN 'lease wygasl, limit prob przekroczony' ELSE runtime_failure END
       WHERE state = 'running' AND agent_id = $1 AND locked_until IS NOT NULL AND locked_until < $2`,
      [this.agentId, now, maxAttempts],
    );
    return r.rowCount ?? 0;
  }

  async extendLease(id: string, now: Date): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET locked_until = $2::timestamptz + make_interval(secs => $3::double precision) WHERE id = $1 AND state = 'running'`,
      [id, now, this.leaseMs / 1000],
    );
  }

  async requeue(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET state = 'queued', locked_until = NULL, attempts = GREATEST(attempts - 1, 0) WHERE id = $1 AND state = 'running'`,
      [id],
    );
  }

  async complete(id: string, result: string): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET state = 'done', locked_until = NULL, runtime_result = $2 WHERE id = $1 AND state = 'running'`,
      [id, result],
    );
  }

  async fail(id: string, reason: string): Promise<void> {
    await this.pool.query(
      `UPDATE tasks SET state = 'failed', locked_until = NULL, runtime_failure = $2 WHERE id = $1 AND state = 'running'`,
      [id, reason],
    );
  }
}
