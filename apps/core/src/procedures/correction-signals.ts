import type { AuditPool } from '../audit/pool.js';
import type { SopSignal } from './improvement.js';

// M5-T05 <- M4-T07: adapter dziennika poprawek ludzi (eval_corrections) na sygnaly SopSignal.
// Poprawka dotyczy kroku procedury, gdy jej `entity` ma postac `procedure:<uuid>:step:<n>`; pozostale pomijamy.
// Przenosimy wylacznie identyfikator zdarzenia i kod powodu (bez hashy i tresci).

export const PROCEDURE_ENTITY_RE = /^procedure:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):step:([1-9][0-9]{0,3})$/i;

export function procedureEntity(procedureId: string, stepNo: number): string {
  return `procedure:${procedureId}:step:${stepNo}`;
}

export interface CorrectionLogRow {
  id: string;
  entity: string;
  reasonCode: string;
  at: Date;
}

export function correctionToSignal(row: CorrectionLogRow): SopSignal | null {
  const m = PROCEDURE_ENTITY_RE.exec(row.entity);
  if (!m) return null;
  return {
    eventId: row.id,
    kind: 'human_correction',
    procedureId: m[1]!.toLowerCase(),
    stepNo: Number(m[2]),
    changeCode: row.reasonCode,
    at: row.at,
  };
}

export function correctionsToSignals(rows: readonly CorrectionLogRow[]): SopSignal[] {
  const out: SopSignal[] = [];
  for (const r of rows) {
    const s = correctionToSignal(r);
    if (s) out.push(s);
  }
  return out;
}

const Q_WINDOW = `SELECT id, entity, reason_code, created_at FROM eval_corrections
  WHERE created_at >= $1 AND created_at <= $2 AND entity LIKE 'procedure:%'
  ORDER BY created_at, id`;

/** Czyta okno dziennika poprawek i zwraca sygnaly dla detectProposals. */
export async function loadCorrectionSignals(pool: Pick<AuditPool, 'query'>, from: Date, to: Date): Promise<SopSignal[]> {
  const { rows } = await pool.query(Q_WINDOW, [from, to]);
  return correctionsToSignals(
    rows.map((r) => {
      const x = r as Record<string, unknown>;
      const at = x['created_at'];
      return {
        id: String(x['id']),
        entity: String(x['entity']),
        reasonCode: String(x['reason_code']),
        at: at instanceof Date ? at : new Date(String(at)),
      };
    }),
  );
}
