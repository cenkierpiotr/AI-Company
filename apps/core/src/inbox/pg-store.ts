import type { InboxStatus, InboxZone } from '@acos/contracts';
import type { AuditPool } from '../audit/pool.js';
import type { InboxItem } from '../policy/engine.js';
import { shouldAuditSample } from './friction.js';
import type { MetricOutcome, MetricRow } from './metrics.js';
import type { DecideCommand, DecideHook, DecideOutcome, InboxAggregates, InboxDraftRecord, InboxFilter, InboxRecord, InboxStore } from './store.js';
import { statusAfter } from './store.js';
import { assignZone } from './zones.js';

const COLUMNS = `id, intent_id, agent_id, intent_type, zone, status, requires_content_preview, approver_id, created_at, decided_at, shown_at, audit_sample, control_item`;

// Pozycja kontrolna nie ma wlasnej intencji (policy-engine jej nie tworzy), a approvals.intent_id jest NOT NULL
// z kluczem obcym do intents. Zakladamy wiec intencje techniczna policy-engine o tym samym id, z koperta
// { payload, taint } - dzieki temu wpis jest spojny z FK, a zapasowy odczyt szkicu (bez wiersza w inbox_drafts) tez dziala.
const Q_CONTROL_INTENT = `INSERT INTO intents (id, type, envelope, status, requires_content_preview, decided_by, decided_at)
   VALUES ($1, $2, $3::jsonb, 'drafted', $4, 'policy-engine', now())
   ON CONFLICT (id) DO NOTHING`;

const Q_APPROVAL_INSERT = `INSERT INTO approvals (intent_id, zone, preview, audit_sample, control_item)
   VALUES ($1, $2, $3::jsonb, $4, $5)
   ON CONFLICT (intent_id) DO NOTHING`;

const Q_DRAFT_INSERT = `INSERT INTO inbox_drafts (approval_id, intent_type, taint, payload)
   SELECT id, $2, $3, $4::jsonb FROM approvals WHERE intent_id = $1
   ON CONFLICT (approval_id) DO NOTHING`;

// Szkic czytamy najpierw z inbox_drafts (migracja 0087), a gdy wiersza nie ma - z koperty intencji.
const Q_DRAFT_SELECT = `SELECT COALESCE(d.intent_type, i.type) AS intent_type,
       COALESCE(d.payload, i.envelope -> 'payload') AS payload,
       COALESCE(d.taint, i.envelope -> 'taint' ->> 'level') AS taint
   FROM approvals a
   JOIN intents i ON i.id = a.intent_id
   LEFT JOIN inbox_drafts d ON d.approval_id = a.id
  WHERE a.id = $1`;

function fromRow(r: Record<string, unknown>): InboxRecord {
  return {
    id: String(r['id']),
    intentId: String(r['intent_id']),
    agentId: r['agent_id'] === null || r['agent_id'] === undefined ? null : String(r['agent_id']),
    type: String(r['intent_type']),
    zone: r['zone'] as InboxZone,
    status: r['status'] as InboxStatus,
    requiresContentPreview: Boolean(r['requires_content_preview']),
    approverId: r['approver_id'] === null || r['approver_id'] === undefined ? null : String(r['approver_id']),
    createdAt: new Date(r['created_at'] as string | Date),
    decidedAt: r['decided_at'] ? new Date(r['decided_at'] as string | Date) : null,
    shownAt: r['shown_at'] ? new Date(r['shown_at'] as string | Date) : null,
    auditSample: Boolean(r['audit_sample']),
    controlItem: Boolean(r['control_item']),
  };
}

// H2: trwaly magazyn skrzynki decyzji (tabele approvals + inbox_drafts, migracja 0087).
// Ten sam kontrakt co InMemoryInboxStore, w tym pozycje kontrolne (dawniej pomijane, bo nie mialy intencji).
export class PgInboxStore implements InboxStore {
  private readonly rng: () => number;

  constructor(private readonly pool: AuditPool, opts: { rng?: () => number } = {}) {
    this.rng = opts.rng ?? Math.random;
  }

  async enqueue(item: InboxItem): Promise<void> {
    const zone = assignZone(item);
    const control = item.control === true;
    const requiresPreview = item.requiresContentPreview;
    if (control) {
      const envelope = { payload: item.payload ?? {}, taint: { level: item.taint ?? 'untrusted' } };
      await this.pool.query(Q_CONTROL_INTENT, [item.intentId, item.type, JSON.stringify(envelope), requiresPreview]);
    }
    const preview = { agent_id: item.agentId, intent_type: item.type, requires_content_preview: requiresPreview };
    await this.pool.query(Q_APPROVAL_INSERT, [
      item.intentId,
      zone,
      JSON.stringify(preview),
      !control && shouldAuditSample(zone, this.rng),
      control,
    ]);
    await this.pool.query(Q_DRAFT_INSERT, [
      item.intentId,
      item.type,
      item.taint ?? 'untrusted',
      JSON.stringify(item.payload ?? {}),
    ]);
  }

  async list(f: InboxFilter): Promise<InboxRecord[]> {
    const params: unknown[] = [];
    const where: string[] = [];
    if (f.status) {
      params.push(f.status);
      where.push(`status = $${params.length}`);
    }
    if (f.zone) {
      params.push(f.zone);
      where.push(`zone = $${params.length}`);
    }
    params.push(f.limit);
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS} FROM inbox_items ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY CASE zone WHEN 'critical' THEN 0 WHEN 'attention' THEN 1 ELSE 2 END, created_at, id
       LIMIT $${params.length}`,
      params,
    );
    return (rows as Record<string, unknown>[]).map(fromRow);
  }

  async aggregates(): Promise<InboxAggregates> {
    const zones = await this.pool.query(`SELECT zone, count(*)::int AS n FROM inbox_items WHERE status = 'pending' GROUP BY zone`);
    const pendingByZone: Record<InboxZone, number> = { critical: 0, attention: 0, routine: 0 };
    let pendingTotal = 0;
    for (const r of zones.rows as Record<string, unknown>[]) {
      const n = Number(r['n']);
      pendingByZone[r['zone'] as InboxZone] = n;
      pendingTotal += n;
    }
    const agents = await this.pool.query(
      `SELECT agent_id, count(*) FILTER (WHERE status = 'pending')::int AS pending,
              count(*) FILTER (WHERE status <> 'pending')::int AS decided
         FROM inbox_items WHERE agent_id IS NOT NULL GROUP BY agent_id ORDER BY agent_id`,
    );
    const perAgent = (agents.rows as Record<string, unknown>[]).map((r) => ({
      agentId: String(r['agent_id']),
      pending: Number(r['pending']),
      decided: Number(r['decided']),
    }));
    return { pendingTotal, pendingByZone, perAgent };
  }

  async get(id: string): Promise<InboxRecord | null> {
    const { rows } = await this.pool.query(`SELECT ${COLUMNS} FROM inbox_items WHERE id = $1`, [id]);
    const r = (rows as Record<string, unknown>[])[0];
    return r ? fromRow(r) : null;
  }

  async draft(id: string): Promise<InboxDraftRecord | null> {
    const { rows } = await this.pool.query(Q_DRAFT_SELECT, [id]);
    const r = (rows as Record<string, unknown>[])[0];
    if (!r) return null;
    const payload = r['payload'];
    const taint = r['taint'];
    return {
      type: String(r['intent_type']),
      taint: taint === 'trusted' || taint === 'internal' ? taint : 'untrusted',
      payload: payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {},
    };
  }

  async markShown(id: string): Promise<void> {
    await this.pool.query('UPDATE approvals SET shown_at = now() WHERE id = $1 AND shown_at IS NULL', [id]);
  }

  async recentApprovals(approverId: string, sinceMs: number): Promise<number[]> {
    const { rows } = await this.pool.query(
      `SELECT decided_at FROM approvals WHERE approver_id = $1 AND status = 'approved_draft' AND decided_at >= $2`,
      [approverId, new Date(sinceMs)],
    );
    return (rows as { decided_at: string | Date }[]).map((r) => new Date(r.decided_at).getTime());
  }

  async metricRows(): Promise<MetricRow[]> {
    const { rows } = await this.pool.query(
      `SELECT zone, shown_at, decided_at, expanded_sections, outcome, control_item, audit_sample FROM decision_metrics`,
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      zone: r['zone'] as InboxZone,
      shownAt: r['shown_at'] ? new Date(r['shown_at'] as string | Date) : null,
      decidedAt: new Date(r['decided_at'] as string | Date),
      expandedSections: Number(r['expanded_sections']),
      outcome: r['outcome'] as MetricOutcome,
      controlItem: Boolean(r['control_item']),
      auditSample: Boolean(r['audit_sample']),
    }));
  }

  async decide(cmd: DecideCommand, hook: DecideHook): Promise<DecideOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Blokada wiersza serializuje rownolegle decyzje o tej samej pozycji.
      const locked = await client.query('SELECT id FROM approvals WHERE id = $1 FOR UPDATE', [cmd.approvalId]);
      if (locked.rows.length === 0) {
        await client.query('ROLLBACK');
        return { kind: 'not_found' };
      }
      const claim = await client.query('SELECT result_ref, created FROM acos_idempotency_claim($1, $2, $3)', [
        `approval:${cmd.approvalId}`,
        cmd.idempotencyKey,
        cmd.fingerprint,
      ]);
      const c = (claim.rows as { result_ref: string; created: boolean }[])[0]!;
      if (!c.created) {
        await client.query('ROLLBACK');
        if (c.result_ref !== cmd.fingerprint) return { kind: 'idempotency_conflict' };
        const rec = await this.get(cmd.approvalId);
        return rec ? { kind: 'ok', record: rec, replayed: true } : { kind: 'not_found' };
      }
      const upd = await client.query(
        `UPDATE approvals SET status = $2, approver_id = $3, decision_pii_ref = $4, decided_at = now()
          WHERE id = $1 AND status = 'pending' RETURNING id`,
        [cmd.approvalId, statusAfter(cmd.decision), cmd.approverId, cmd.piiRef],
      );
      if (upd.rows.length === 0) {
        // Rozstrzygnieta wczesniej innym kluczem: cofamy takze zajecie klucza.
        await client.query('ROLLBACK');
        return { kind: 'already_decided' };
      }
      const { rows } = await client.query(`SELECT ${COLUMNS} FROM inbox_items WHERE id = $1`, [cmd.approvalId]);
      const record = fromRow((rows as Record<string, unknown>[])[0]!);
      // Pozycja kontrolna nigdy nie wychodzi na zewnatrz: brak wpisu w outboxie.
      if (!record.controlItem) {
        await client.query('INSERT INTO outbox (subject, envelope) VALUES ($1, $2::jsonb)', [cmd.subject, JSON.stringify(cmd.envelope)]);
      }
      await client.query(
        `INSERT INTO decision_metrics (approval_id, zone, shown_at, decided_at, expanded_sections, outcome, control_item, audit_sample)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [record.id, record.zone, record.shownAt, record.decidedAt, cmd.expandedSections, cmd.outcome, record.controlItem, record.auditSample],
      );
      await hook(record, client);
      await client.query('COMMIT');
      return { kind: 'ok', record, replayed: false };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
