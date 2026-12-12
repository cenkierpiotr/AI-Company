import type { AuditPool } from '../audit/pool.js';
import type { RegressionResult, RegressionResultStore } from './regression-runner.js';

// W21: trwaly rejestr wynikow regresji (tabela regression_results, migracja 0151).
// Jeden wiersz na przypadek; przebieg = komplet wierszy z tym samym created_at (jedna transakcja).
// Tylko hashe i kody, bez tresci. Prog nie jest zapisywany: latest() odtwarza wynik z progiem 1.

const Q_INSERT = `INSERT INTO regression_results (prompt_change_id, entity, expected_hash, actual_hash, passed, model)`;
const Q_LATEST = `SELECT entity, actual_hash, passed, model FROM regression_results
   WHERE prompt_change_id = $1
     AND created_at = (SELECT MAX(created_at) FROM regression_results WHERE prompt_change_id = $1)
   ORDER BY entity`;

export class PgRegressionResultStore implements RegressionResultStore {
  constructor(private readonly pool: AuditPool) {}

  async save(r: RegressionResult): Promise<void> {
    const outcomes = r.caseOutcomes ?? [];
    if (outcomes.length === 0) return;
    // Jedno zapytanie: wszystkie wiersze dostaja identyczne created_at (now() liczone raz na instrukcje).
    const params: unknown[] = [r.changeId, r.model ?? null];
    const values = outcomes.map((c) => {
      params.push(c.entity, c.expectedHash, c.actualHash, c.passed);
      const i = params.length;
      return `($1, $${i - 3}, $${i - 2}, $${i - 1}, $${i}, $2)`;
    });
    await this.pool.query(`${Q_INSERT} VALUES ${values.join(', ')}`, params);
  }

  async latest(changeId: string): Promise<RegressionResult | undefined> {
    const res = await this.pool.query(Q_LATEST, [changeId]);
    const rows = res.rows as Record<string, unknown>[];
    if (rows.length === 0) return undefined;
    const passedCount = rows.filter((x) => Boolean(x['passed'])).length;
    const total = rows.length;
    const model = rows[0]!['model'];
    return {
      changeId,
      passed: passedCount === total,
      total,
      passedCount,
      failedCount: total - passedCount,
      passRate: passedCount / total,
      threshold: 1,
      failedCaseIds: rows.filter((x) => !x['passed']).map((x) => String(x['entity'])),
      ...(typeof model === 'string' ? { model } : {}),
    };
  }
}
