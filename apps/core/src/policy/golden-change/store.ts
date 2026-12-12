import type { GoldenChangeProposal, GoldenChangeStatus, GoldenRule } from '@acos/contracts';
import type { Pool } from 'pg';

// OIC-T12: magazyn propozycji zmian złotych reguł i efektywnych wersji reguł po zatwierdzeniu.
export interface DecisionRecord {
  id: string;
  status: Exclude<GoldenChangeStatus, 'pending'>;
  decidedBy: string;
  decidedAt: string;
  decisionNote?: string;
  // Tylko przy zatwierdzeniu: nowa wersja reguły i jej pełna treść (zapis atomowy z decyzją).
  approved?: { rule: GoldenRule };
}

export interface GoldenChangeStore {
  // Idempotencja: ten sam (autor, klucz) zwraca istniejącą propozycję zamiast tworzyć nową.
  insert(p: GoldenChangeProposal, idempotencyKey?: string): Promise<{ proposal: GoldenChangeProposal; created: boolean }>;
  get(id: string): Promise<GoldenChangeProposal | undefined>;
  list(status?: GoldenChangeStatus): Promise<GoldenChangeProposal[]>;
  // Decyzja tylko dla propozycji pending; zwraca false, gdy już rozstrzygnięta (wyścig dwóch decydentów).
  decide(d: DecisionRecord): Promise<boolean>;
  // Najnowsze zatwierdzone wersje reguł (po jednej na regułę).
  latestVersions(): Promise<GoldenRule[]>;
}

export class InMemoryGoldenChangeStore implements GoldenChangeStore {
  private readonly proposals = new Map<string, GoldenChangeProposal>();
  private readonly idem = new Map<string, string>();
  private readonly versions = new Map<string, GoldenRule>();

  async insert(p: GoldenChangeProposal, idempotencyKey?: string) {
    if (idempotencyKey) {
      const existing = this.idem.get(`${p.proposedBy}|${idempotencyKey}`);
      if (existing) return { proposal: this.proposals.get(existing)!, created: false };
      this.idem.set(`${p.proposedBy}|${idempotencyKey}`, p.id);
    }
    this.proposals.set(p.id, p);
    return { proposal: p, created: true };
  }

  async get(id: string) {
    return this.proposals.get(id);
  }

  async list(status?: GoldenChangeStatus) {
    return [...this.proposals.values()]
      .filter((p) => status === undefined || p.status === status)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  }

  async decide(d: DecisionRecord) {
    const p = this.proposals.get(d.id);
    if (!p || p.status !== 'pending') return false;
    const next: GoldenChangeProposal = {
      ...p,
      status: d.status,
      decidedBy: d.decidedBy,
      decidedAt: d.decidedAt,
      ...(d.decisionNote !== undefined ? { decisionNote: d.decisionNote } : {}),
      ...(d.approved ? { newVersion: d.approved.rule.version } : {}),
    };
    this.proposals.set(d.id, next);
    if (d.approved) this.versions.set(d.approved.rule.id, d.approved.rule);
    return true;
  }

  async latestVersions() {
    return [...this.versions.values()];
  }
}

interface ChangeRow {
  id: string;
  rule_id: string;
  base_version: number;
  proposed_by: string;
  patch: GoldenChangeProposal['patch'];
  reason: string;
  status: GoldenChangeStatus;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
  new_version: number | null;
}

const COLS =
  'id, rule_id, base_version, proposed_by, patch, reason, status, created_at, decided_by, decided_at, decision_note, new_version';

function toProposal(r: ChangeRow): GoldenChangeProposal {
  return {
    id: r.id,
    ruleId: r.rule_id,
    baseVersion: r.base_version,
    proposedBy: r.proposed_by,
    patch: r.patch,
    reason: r.reason,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
    ...(r.decided_by ? { decidedBy: r.decided_by } : {}),
    ...(r.decided_at ? { decidedAt: new Date(r.decided_at).toISOString() } : {}),
    ...(r.decision_note ? { decisionNote: r.decision_note } : {}),
    ...(r.new_version !== null ? { newVersion: r.new_version } : {}),
  };
}

export class PgGoldenChangeStore implements GoldenChangeStore {
  constructor(private readonly pool: Pool) {}

  async insert(p: GoldenChangeProposal, idempotencyKey?: string) {
    const ins = await this.pool.query<ChangeRow>(
      `INSERT INTO golden_rule_changes (id, rule_id, base_version, proposed_by, patch, reason, idempotency_key, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
       ON CONFLICT (proposed_by, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING ${COLS}`,
      [p.id, p.ruleId, p.baseVersion, p.proposedBy, JSON.stringify(p.patch), p.reason, idempotencyKey ?? null, p.createdAt],
    );
    if (ins.rows[0]) return { proposal: toProposal(ins.rows[0]), created: true };
    const ex = await this.pool.query<ChangeRow>(
      `SELECT ${COLS} FROM golden_rule_changes WHERE proposed_by = $1 AND idempotency_key = $2`,
      [p.proposedBy, idempotencyKey],
    );
    return { proposal: toProposal(ex.rows[0]!), created: false };
  }

  async get(id: string) {
    const { rows } = await this.pool.query<ChangeRow>(`SELECT ${COLS} FROM golden_rule_changes WHERE id = $1`, [id]);
    return rows[0] ? toProposal(rows[0]) : undefined;
  }

  async list(status?: GoldenChangeStatus) {
    const { rows } = await this.pool.query<ChangeRow>(
      `SELECT ${COLS} FROM golden_rule_changes WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at, id`,
      [status ?? null],
    );
    return rows.map(toProposal);
  }

  async decide(d: DecisionRecord) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const upd = await client.query(
        `UPDATE golden_rule_changes
            SET status = $2, decided_by = $3, decided_at = $4, decision_note = $5, new_version = $6
          WHERE id = $1 AND status = 'pending'`,
        [d.id, d.status, d.decidedBy, d.decidedAt, d.decisionNote ?? null, d.approved?.rule.version ?? null],
      );
      if (upd.rowCount !== 1) {
        await client.query('ROLLBACK');
        return false;
      }
      if (d.approved) {
        const r = d.approved.rule;
        await client.query(
          `INSERT INTO golden_rule_versions (rule_id, version, rule, approved_by, review_due_at)
           VALUES ($1, $2, $3::jsonb, $4, $5)`,
          [r.id, r.version, JSON.stringify(r), d.decidedBy, r.reviewDueAt],
        );
      }
      await client.query('COMMIT');
      return true;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async latestVersions() {
    const { rows } = await this.pool.query<{ rule: GoldenRule }>(
      `SELECT DISTINCT ON (rule_id) rule FROM golden_rule_versions ORDER BY rule_id, version DESC`,
    );
    return rows.map((r) => r.rule);
  }
}
