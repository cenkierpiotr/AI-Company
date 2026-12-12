import type { TaintLedgerStore } from './tools.js';
import type { TaskQueryDb } from './task-ownership.js';

/** F-33: trwaly, wspoldzielony ledger taint w Postgresie (tabela mcp_taint_ledger, tylko uuid agenta i kod zrodla). */
export class PgTaintLedgerStore implements TaintLedgerStore {
  constructor(private readonly db: TaskQueryDb) {}

  async note(agentId: string, source: string, atMs: number): Promise<void> {
    await this.db.query(
      `INSERT INTO mcp_taint_ledger (agent_id, source_code, noted_at) VALUES ($1, $2, to_timestamp($3 / 1000.0))
       ON CONFLICT (agent_id, source_code) DO UPDATE SET noted_at = EXCLUDED.noted_at`,
      [agentId, source, atMs],
    );
  }

  async live(agentId: string, sinceMs: number): Promise<string[]> {
    await this.db.query('DELETE FROM mcp_taint_ledger WHERE agent_id = $1 AND noted_at < to_timestamp($2 / 1000.0)', [agentId, sinceMs]);
    const r = await this.db.query('SELECT source_code FROM mcp_taint_ledger WHERE agent_id = $1', [agentId]);
    return r.rows.map((x) => String(x['source_code']));
  }
}
