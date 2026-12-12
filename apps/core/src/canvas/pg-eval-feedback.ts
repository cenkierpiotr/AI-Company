import type { AuditPool } from '../audit/pool.js';
import { REASON_CODES, PromptChangeError, hashText } from './eval-feedback.js';
import type { Approver, EvalCorrection, PromptChange, RecordCorrectionInput } from './eval-feedback.js';

// M4-T07: trwale magazyny sprzezenia zwrotnego (tabele eval_corrections i prompt_changes, migracja 0125).
// Wylacznie hashe sha256 i kody; tresci poprawek nie widzi ani baza, ani log.

const CORR_COLS = 'id, entity, before_hash, after_hash, reason_code, usable_for_eval';
const Q_CORR_INSERT = `INSERT INTO eval_corrections (entity, before_hash, after_hash, reason_code, usable_for_eval)
   VALUES ($1, $2, $3, $4, $5) RETURNING ${CORR_COLS}`;
const Q_CORR_LIST = `SELECT ${CORR_COLS} FROM eval_corrections ORDER BY created_at, id`;
const Q_CORR_EVAL = `SELECT ${CORR_COLS} FROM eval_corrections WHERE usable_for_eval ORDER BY created_at, id`;

function corrFromRow(r: Record<string, unknown>): EvalCorrection {
  return {
    id: String(r['id']),
    entity: String(r['entity']),
    beforeHash: String(r['before_hash']),
    afterHash: String(r['after_hash']),
    reasonCode: r['reason_code'] as EvalCorrection['reasonCode'],
    usableForEval: Boolean(r['usable_for_eval']),
  };
}

export class PgEvalCorrectionStore {
  constructor(private readonly pool: AuditPool) {}

  async record(i: RecordCorrectionInput): Promise<EvalCorrection> {
    if (!REASON_CODES.includes(i.reasonCode)) throw new Error(`Nieznany kod powodu: ${String(i.reasonCode)}`);
    if (i.before === i.after) throw new Error('Brak zmiany tresci: to nie jest poprawka');
    const { rows } = await this.pool.query(Q_CORR_INSERT, [
      i.entity,
      hashText(i.before),
      hashText(i.after),
      i.reasonCode,
      i.usableForEval ?? true,
    ]);
    return corrFromRow(rows[0] as Record<string, unknown>);
  }

  async list(): Promise<EvalCorrection[]> {
    const { rows } = await this.pool.query(Q_CORR_LIST);
    return rows.map((r) => corrFromRow(r as Record<string, unknown>));
  }

  async evalSet(): Promise<EvalCorrection[]> {
    const { rows } = await this.pool.query(Q_CORR_EVAL);
    return rows.map((r) => corrFromRow(r as Record<string, unknown>));
  }
}

const CH_COLS = 'id, prompt_id, new_hash, proposed_by, status, regression_passed, approved_by';
const Q_CH_INSERT = `INSERT INTO prompt_changes (prompt_id, new_hash, proposed_by) VALUES ($1, $2, $3) RETURNING ${CH_COLS}`;
const Q_CH_SELECT = `SELECT ${CH_COLS} FROM prompt_changes WHERE id = $1`;
const Q_CH_REGRESSION = `UPDATE prompt_changes SET regression_passed = $2 WHERE id = $1`;
const Q_CH_APPROVE = `UPDATE prompt_changes SET approved_by = $2 WHERE id = $1`;
const Q_CH_ACTIVATE = `UPDATE prompt_changes SET status = 'active', activated_at = $2 WHERE id = $1 RETURNING ${CH_COLS}`;
const Q_CH_LIST = `SELECT ${CH_COLS} FROM prompt_changes ORDER BY created_at DESC, id`;
const Q_CH_ACTIVE_HASH = `SELECT new_hash FROM prompt_changes WHERE prompt_id = $1 AND status = 'active'
   ORDER BY activated_at DESC, id LIMIT 1`;

function changeFromRow(r: Record<string, unknown>): PromptChange {
  return {
    id: String(r['id']),
    promptId: String(r['prompt_id']),
    newHash: String(r['new_hash']),
    proposedBy: String(r['proposed_by']),
    status: r['status'] as PromptChange['status'],
    regressionPassed: r['regression_passed'] === null || r['regression_passed'] === undefined ? null : Boolean(r['regression_passed']),
    approvedBy: r['approved_by'] === null || r['approved_by'] === undefined ? null : String(r['approved_by']),
  };
}

export class PgPromptChangeGate {
  constructor(private readonly pool: AuditPool, private readonly clock: { now(): Date }) {}

  async propose(i: { promptId: string; newHash: string; proposedBy: string }): Promise<PromptChange> {
    const { rows } = await this.pool.query(Q_CH_INSERT, [i.promptId, i.newHash, i.proposedBy]);
    return changeFromRow(rows[0] as Record<string, unknown>);
  }

  async recordRegression(id: string, r: { passed: boolean }): Promise<void> {
    await this.must(id);
    await this.pool.query(Q_CH_REGRESSION, [id, r.passed]);
  }

  async approve(id: string, by: Approver): Promise<void> {
    if (by.kind !== 'human') throw new PromptChangeError('Zmiane promptu zatwierdza wylacznie czlowiek');
    await this.must(id);
    await this.pool.query(Q_CH_APPROVE, [id, by.id]);
  }

  async activate(id: string): Promise<PromptChange> {
    const c = await this.must(id);
    if (c.regressionPassed === null) throw new PromptChangeError('Brak przebiegu regresji');
    if (!c.regressionPassed) throw new PromptChangeError('Przebieg regresji nieudany');
    if (!c.approvedBy) throw new PromptChangeError('Brak zatwierdzenia czlowieka');
    const { rows } = await this.pool.query(Q_CH_ACTIVATE, [id, this.clock.now()]);
    return changeFromRow(rows[0] as Record<string, unknown>);
  }

  async activeHash(promptId: string): Promise<string | undefined> {
    const { rows } = await this.pool.query(Q_CH_ACTIVE_HASH, [promptId]);
    return rows.length === 0 ? undefined : String((rows[0] as Record<string, unknown>)['new_hash']);
  }

  async list(): Promise<PromptChange[]> {
    const { rows } = await this.pool.query(Q_CH_LIST);
    return rows.map((r) => changeFromRow(r as Record<string, unknown>));
  }

  async get(id: string): Promise<PromptChange | undefined> {
    const { rows } = await this.pool.query(Q_CH_SELECT, [id]);
    return rows.length === 0 ? undefined : changeFromRow(rows[0] as Record<string, unknown>);
  }

  private async must(id: string): Promise<PromptChange> {
    const { rows } = await this.pool.query(Q_CH_SELECT, [id]);
    if (rows.length === 0) throw new PromptChangeError(`Brak zmiany ${id}`);
    return changeFromRow(rows[0] as Record<string, unknown>);
  }
}
