import { createHash } from 'node:crypto';

// Rejestracja agenta serwisowego (agent-worker) przy instalacji. Wywolywac kontem admina (kontener migrate):
// app_rw nie ma INSERT na ai_systems, a trigger 0016 wymaga ai_system_id dla status 'active'.
// Idempotentne: istniejacy agent o tym id nie jest zmieniany.

export type SqlRunner = (text: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;
export interface TxRunner {
  begin<T>(fn: (q: SqlRunner) => Promise<T>): Promise<T>;
}

export const SERVICE_MANIFEST_NAME = 'acos-agent-worker';
export const SERVICE_AI_SYSTEM_NAME = 'acos-agent-worker';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SPEC_YAML = 'name: acos-agent-worker\nrole: service\n';

export async function registerServiceAgent(db: TxRunner, agentId: string): Promise<'created' | 'exists'> {
  if (!UUID_RE.test(agentId)) throw new Error('registerServiceAgent: AGENT_ID musi byc UUID');
  return db.begin(async (q) => {
    await q('SELECT pg_advisory_xact_lock($1)', [470_002]);
    if ((await q('SELECT 1 FROM agents WHERE id = $1', [agentId])).length > 0) return 'exists';
    const person = await q("INSERT INTO people (kind) VALUES ('agent') RETURNING id");
    const personId = String(person[0]?.['id']);
    let manifest = await q('SELECT id FROM agent_manifests WHERE name = $1 AND version = 1', [SERVICE_MANIFEST_NAME]);
    if (manifest.length === 0) {
      manifest = await q(
        'INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ($1, 1, $2, $3, 1) RETURNING id',
        [SERVICE_MANIFEST_NAME, SPEC_YAML, createHash('sha256').update(SPEC_YAML).digest('hex')],
      );
    }
    // provider 'codix': jedyna wartosc CHECK zgodna z istniejacym adapterem aktywacji (PgAgentActivation); nie oznacza dostawcy LLM.
    const sys = await q(
      `INSERT INTO ai_systems (name, version, purpose, risk_class, provider)
       VALUES ($1, 1, 'Agent serwisowy ACOS (agent-worker): wykonuje zadania agentow', 'limited', 'codix')
       ON CONFLICT (name, version) DO UPDATE SET updated_at = now() RETURNING id`,
      [SERVICE_AI_SYSTEM_NAME],
    );
    await q(
      `INSERT INTO agents (id, person_id, person_kind, manifest_id, status, ai_system_id)
       VALUES ($1, $2, 'agent', $3, 'active', $4)`,
      [agentId, personId, String(manifest[0]?.['id']), String(sys[0]?.['id'])],
    );
    return 'created';
  });
}
