import type { AuditSink } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { PolicyReader, PolicyScope } from './store.js';

// Jedyna druga ścieżka zmiany effective_autonomy: degradacja po incydencie, wyłącznie W DÓŁ (ADR-0007).
export interface PolicyDegrader {
  lowerEffective(
    scope: PolicyScope,
    targetId: string | null,
    level: number,
    reason: string,
  ): Promise<{ previous: number; current: number } | null>;
}

export class PgPolicyDegrader implements PolicyDegrader {
  constructor(private readonly db: Queryable) {}

  async lowerEffective(scope: PolicyScope, targetId: string | null, level: number, reason: string) {
    // Warunek effective_autonomy > $3 gwarantuje brak awansu nawet przy wyścigu.
    const res = await this.db.query(
      `UPDATE policies p SET effective_autonomy = $3, set_at = now(), reason = $4, change_source = 'degrade'
         FROM (SELECT id, effective_autonomy AS prev FROM policies
                WHERE scope = $1 AND target_id IS NOT DISTINCT FROM $2 FOR UPDATE) old
        WHERE p.id = old.id AND p.effective_autonomy > $3
        RETURNING old.prev AS previous, p.effective_autonomy AS current`,
      [scope, targetId, level, reason],
    );
    const r = res.rows[0];
    return r ? { previous: Number(r['previous']), current: Number(r['current']) } : null;
  }
}

export interface DegradeDeps {
  reader: PolicyReader;
  degrader: PolicyDegrader;
  audit: AuditSink;
}

export interface DegradeRequest {
  scope: PolicyScope;
  targetId: string | null;
  toLevel: number;
  trigger: string; // kod techniczny, np. "incident"
  incidentId?: string;
  reason: string; // wolny tekst: tylko do tabeli i payload (HMAC)
}

export type DegradeResult = { changed: true; from: number; to: number } | { changed: false };

export async function degradeAutonomy(deps: DegradeDeps, req: DegradeRequest): Promise<DegradeResult> {
  if (!Number.isInteger(req.toLevel) || req.toLevel < 1 || req.toLevel > 4) {
    throw new Error(`Poziom docelowy degradacji musi być liczbą całkowitą 1-4 (jest: ${req.toLevel}).`);
  }
  const current = await deps.reader.get(req.scope, req.targetId);
  const lowered =
    current && current.effectiveAutonomy > req.toLevel
      ? await deps.degrader.lowerEffective(req.scope, req.targetId, req.toLevel, req.reason)
      : null;
  const from = lowered?.previous ?? current?.effectiveAutonomy ?? 1;
  await deps.audit.append({
    actor: { kind: 'system', id: 'policy-degrader' },
    action: 'policy.autonomy.degraded',
    meta: {
      scope: req.scope,
      target_id: req.targetId,
      from_state: `L${from}`,
      to_state: `L${lowered ? lowered.current : from}`,
      trigger: req.trigger,
      result: lowered ? 'applied' : 'noop',
      ...(req.incidentId ? { intent_id: req.incidentId } : {}),
    },
    payload: { reason: req.reason },
  });
  return lowered ? { changed: true, from: lowered.previous, to: lowered.current } : { changed: false };
}
