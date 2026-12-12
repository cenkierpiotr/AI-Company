import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { PolicyReader, PolicyRow, PolicyScope } from './store.js';

// Jedyna ścieżka PODNIESIENIA effective_autonomy: ręczna decyzja admina (ADR-0007).
// L3 i L4 dodatkowo wymagają zielonej bramki (wyniki testów adversarial skilla). Brak bramki = odmowa.
export interface PromotionGate {
  isGreen(scope: PolicyScope, targetId: string | null): Promise<boolean>;
}
export const denyAllGate: PromotionGate = { isGreen: async () => false };

export interface PolicyWrite {
  scope: PolicyScope;
  targetId: string | null;
  maxAutonomy: number;
  effectiveAutonomy: number;
  setBy: string;
  reason: string;
}
export interface PolicyWriter {
  writeEffective(w: PolicyWrite): Promise<PolicyRow>;
}

export class PgPolicyWriter implements PolicyWriter {
  constructor(private readonly db: Queryable) {}

  async writeEffective(w: PolicyWrite): Promise<PolicyRow> {
    const res = await this.db.query(
      `INSERT INTO policies (scope, target_id, max_autonomy, effective_autonomy, set_by, reason, change_source)
       VALUES ($1, $2, $3, $4, $5, $6, 'admin')
       ON CONFLICT (scope, COALESCE(target_id::text, ''))
       DO UPDATE SET max_autonomy = EXCLUDED.max_autonomy, effective_autonomy = EXCLUDED.effective_autonomy,
                     set_by = EXCLUDED.set_by, set_at = now(), reason = EXCLUDED.reason, change_source = 'admin'
       RETURNING id, scope, target_id, max_autonomy, effective_autonomy, set_by, set_at, reason`,
      [w.scope, w.targetId, w.maxAutonomy, w.effectiveAutonomy, w.setBy, w.reason],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis polityki nie zwrócił wiersza.');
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

export interface SetPolicyDeps {
  reader: PolicyReader;
  writer: PolicyWriter;
  gate: PromotionGate;
  audit: AuditSink;
}

export interface SetPolicyRequest {
  actor: { id: string; role: 'admin' | 'approver' | 'viewer' };
  scope: PolicyScope;
  targetId: string | null;
  effectiveAutonomy: number;
  maxAutonomy?: number;
  reason: string;
  correlationId: string;
}

export type SetPolicyResult =
  | { ok: true; row: PolicyRow; promoted: boolean }
  | { ok: false; error: ActionableError };

const isLevel = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 4;

export async function setPolicy(deps: SetPolicyDeps, req: SetPolicyRequest): Promise<SetPolicyResult> {
  const cid = req.correlationId;
  const bad = (message: string, field: string): SetPolicyResult => ({
    ok: false,
    error: createError({ code: 'VALIDATION_FAILED', message, correlation_id: cid, field_errors: [{ field, message }] }),
  });

  if (req.actor.role !== 'admin') {
    return { ok: false, error: createError({ code: 'FORBIDDEN', message: 'Zmiana autonomii wymaga roli admin.', correlation_id: cid }) };
  }
  if (req.reason.trim() === '') return bad('Powód zmiany jest wymagany.', 'reason');
  if (!isLevel(req.effectiveAutonomy)) return bad('Poziom autonomii musi być liczbą całkowitą 1-4.', 'effective_autonomy');
  if (req.maxAutonomy !== undefined && !isLevel(req.maxAutonomy)) return bad('Limit autonomii musi być liczbą całkowitą 1-4.', 'max_autonomy');
  if (req.scope === 'instance' && req.targetId !== null) return bad('Scope instance nie przyjmuje target_id.', 'target_id');
  if (req.scope === 'agent' && req.targetId === null) return bad('Scope agent wymaga target_id.', 'target_id');

  const existing = await deps.reader.get(req.scope, req.targetId);
  const max = req.maxAutonomy ?? existing?.maxAutonomy ?? 1;
  if (req.effectiveAutonomy > max) return bad('Poziom autonomii nie może przekraczać limitu max_autonomy.', 'effective_autonomy');

  const from = existing?.effectiveAutonomy ?? 1;
  const promoted = req.effectiveAutonomy > from;
  const auditMeta = (result: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    scope: req.scope,
    target_id: req.targetId,
    from_state: `L${from}`,
    to_state: `L${req.effectiveAutonomy}`,
    result,
    ...extra,
  });
  const actor = { kind: 'human' as const, id: req.actor.id };

  if (req.effectiveAutonomy >= 3) {
    let green = false;
    try {
      green = await deps.gate.isGreen(req.scope, req.targetId);
    } catch {
      green = false; // fail closed
    }
    if (!green) {
      await deps.audit.append({
        actor,
        action: 'policy.autonomy.set_rejected',
        meta: auditMeta('rejected', { reason_code: 'FORBIDDEN' }),
        payload: { reason: req.reason },
      });
      return {
        ok: false,
        error: createError({
          code: 'FORBIDDEN',
          message: 'L3 i L4 wymagają zielonego wyniku testów adversarial skilla.',
          correlation_id: cid,
        }),
      };
    }
  }

  const row = await deps.writer.writeEffective({
    scope: req.scope,
    targetId: req.targetId,
    maxAutonomy: max,
    effectiveAutonomy: req.effectiveAutonomy,
    setBy: req.actor.id,
    reason: req.reason,
  });
  await deps.audit.append({
    actor,
    action: 'policy.autonomy.set',
    meta: auditMeta('applied'),
    payload: { reason: req.reason },
  });
  return { ok: true, row, promoted };
}
