import type { Queryable } from '../safety/counter-store.js';

export type PolicyScope = 'instance' | 'agent';

export interface PolicyRow {
  id: string;
  scope: PolicyScope;
  targetId: string | null;
  maxAutonomy: number;
  effectiveAutonomy: number;
  setBy: string | null;
  setAt: Date;
  reason: string;
}

// Odczyt polityk. Zapisy są wyłącznie w admin-set.ts (w górę) i degrade.ts (w dół).
export interface PolicyReader {
  get(scope: PolicyScope, targetId: string | null): Promise<PolicyRow | null>;
}

export class PgPolicyReader implements PolicyReader {
  constructor(private readonly db: Queryable) {}

  async get(scope: PolicyScope, targetId: string | null): Promise<PolicyRow | null> {
    const res = await this.db.query(
      `SELECT id, scope, target_id, max_autonomy, effective_autonomy, set_by, set_at, reason
         FROM policies WHERE scope = $1 AND target_id IS NOT DISTINCT FROM $2`,
      [scope, targetId],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r['id']),
      scope: r['scope'] as PolicyScope,
      targetId: (r['target_id'] as string | null) ?? null,
      maxAutonomy: Number(r['max_autonomy']),
      effectiveAutonomy: Number(r['effective_autonomy']),
      setBy: (r['set_by'] as string | null) ?? null,
      setAt: r['set_at'] as Date,
      reason: String(r['reason']),
    };
  }
}
