import type { ActivationResult, AgentActivationPort } from '../ai-hr/activation.js';
import type { Queryable } from '../safety/counter-store.js';
import { agentUuidFor } from './seed.js';

/**
 * Adapter Postgres aktywacji zatrudnionego agenta. Trigger bazy (0016) wymaga ai_system_id dla status active.
 * Gdy wiersz agents nie ma ai_system_id, tworzymy powiazany wpis rejestru AI (ai_systems) i linkujemy go
 * oraz aktywujemy w JEDNYM zapytaniu (CTE = jedna transakcja): brak stanu posredniego, idempotentne (UNIQUE name+version).
 */
export class PgAgentActivation implements AgentActivationPort {
  constructor(private readonly db: Queryable) {}

  async activate(draftId: string): Promise<ActivationResult> {
    const personId = agentUuidFor(`ai-hr:${draftId}`);
    const cur = await this.db.query('SELECT status, ai_system_id FROM agents WHERE person_id = $1', [personId]);
    const row = cur.rows[0];
    if (!row) return 'blocked_no_agent';
    if (row['status'] === 'active') return 'already_active';
    if (!row['ai_system_id']) {
      await this.db.query(
        `WITH s AS (
           INSERT INTO ai_systems (name, version, purpose, risk_class, provider)
           VALUES ($2, 1, $3, 'limited', 'codix')
           ON CONFLICT (name, version) DO UPDATE SET updated_at = now()
           RETURNING id)
         UPDATE agents SET ai_system_id = s.id, status = 'active' FROM s
         WHERE agents.person_id = $1 AND agents.ai_system_id IS NULL AND agents.status <> 'active'`,
        [personId, `ai-hr:${draftId}`, `Agent AI zatrudniony przez AI HR (szkic roli ${draftId})`],
      );
      return 'activated';
    }
    await this.db.query("UPDATE agents SET status = 'active' WHERE person_id = $1 AND status <> 'active'", [personId]);
    return 'activated';
  }
}
