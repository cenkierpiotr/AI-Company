import type { ProcedureStep } from '@acos/contracts';
import type { AuditPool } from '../audit/pool.js';
import type { ProcedureVersionWriter } from './improvement.js';

// M5-T03/T05: zapis niemutowalnych wersji procedur (tabele procedures i procedure_versions, migracja 0135).
// Nowa wersja = INSERT z numerem max+1 i przestawienie current_version_id w jednej transakcji; blokada wiersza
// procedury (FOR UPDATE) serializuje rownolegle zapisy tej samej procedury.

const Q_CURRENT = 'SELECT current_version_id FROM procedures WHERE id = $1';
const Q_LOCK = 'SELECT id FROM procedures WHERE id = $1 FOR UPDATE';
const Q_NEXT_NUM = 'SELECT COALESCE(MAX(version_num), 0) + 1 AS next FROM procedure_versions WHERE procedure_id = $1';
const Q_INSERT = `INSERT INTO procedure_versions (procedure_id, version_num, steps, created_by_actor,
  approved_by_person_id, approved_at) VALUES ($1, $2, $3::jsonb, $4, $5, $6) RETURNING id`;
const Q_SET_CURRENT = 'UPDATE procedures SET current_version_id = $2 WHERE id = $1';

export class PgProcedureVersionWriter implements ProcedureVersionWriter {
  constructor(private readonly pool: AuditPool) {}

  async currentVersionId(procedureId: string): Promise<string | null> {
    const { rows } = await this.pool.query(Q_CURRENT, [procedureId]);
    const r = rows[0] as { current_version_id: string | null } | undefined;
    return r?.current_version_id ? String(r.current_version_id) : null;
  }

  async createVersion(input: Parameters<ProcedureVersionWriter['createVersion']>[0]): Promise<{ versionId: string }> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const locked = await c.query(Q_LOCK, [input.procedureId]);
      if (locked.rows.length === 0) throw new Error(`Brak procedury ${input.procedureId}`);
      const next = await c.query(Q_NEXT_NUM, [input.procedureId]);
      const num = Number((next.rows[0] as { next: number | string }).next);
      const ins = await c.query(Q_INSERT, [
        input.procedureId, num, JSON.stringify(input.steps as ProcedureStep[]), input.createdByActor,
        input.approvedByPersonId, input.approvedAt,
      ]);
      const versionId = String((ins.rows[0] as { id: string }).id);
      await c.query(Q_SET_CURRENT, [input.procedureId, versionId]);
      await c.query('COMMIT');
      return { versionId };
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
}
