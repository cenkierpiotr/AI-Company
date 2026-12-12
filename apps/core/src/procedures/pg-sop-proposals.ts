import type { AuditPool } from '../audit/pool.js';
import type { ProposalDraft, SopProposal, SopProposalStore } from './improvement.js';

// M5-T05: trwaly magazyn propozycji (tabela sop_proposals, migracja 0133).
const COLS = 'id, procedure_id, base_version_id, diff, evidence, status, decided_by_person_id';
const Q_INSERT = `INSERT INTO sop_proposals (procedure_id, base_version_id, diff, evidence)
   VALUES ($1, $2, $3::jsonb, $4::jsonb) RETURNING ${COLS}`;
const Q_GET = `SELECT ${COLS} FROM sop_proposals WHERE id = $1`;
const Q_DECIDE = `UPDATE sop_proposals SET status = $2, decided_by_person_id = $3, decided_at = $4
   WHERE id = $1 AND status = 'draft' RETURNING id`;

function fromRow(r: Record<string, unknown>): SopProposal {
  return {
    id: String(r['id']),
    procedureId: String(r['procedure_id']),
    baseVersionId: String(r['base_version_id']),
    diff: r['diff'] as SopProposal['diff'],
    evidence: r['evidence'] as SopProposal['evidence'],
    status: r['status'] as SopProposal['status'],
    decidedByPersonId: r['decided_by_person_id'] === null ? null : String(r['decided_by_person_id']),
  };
}

export class PgSopProposalStore implements SopProposalStore {
  constructor(private readonly pool: AuditPool) {}

  async insert(d: ProposalDraft): Promise<SopProposal> {
    const { rows } = await this.pool.query(Q_INSERT, [d.procedureId, d.baseVersionId, JSON.stringify(d.diff), JSON.stringify(d.evidence)]);
    return fromRow(rows[0] as Record<string, unknown>);
  }

  async get(id: string): Promise<SopProposal | null> {
    const { rows } = await this.pool.query(Q_GET, [id]);
    return rows[0] ? fromRow(rows[0] as Record<string, unknown>) : null;
  }

  async decide(id: string, status: 'accepted' | 'rejected', personId: string, at: Date): Promise<boolean> {
    const { rows } = await this.pool.query(Q_DECIDE, [id, status, personId, at]);
    return rows.length > 0;
  }
}
