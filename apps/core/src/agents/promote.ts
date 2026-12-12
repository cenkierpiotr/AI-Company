import { setPolicy, type SetPolicyDeps, type SetPolicyRequest, type SetPolicyResult } from '../policy/admin-set.js';
import { requireAccreditation, type AccreditationRepo } from './accreditation.js';

// Awans agenta: tylko ze sciezki admin-set (setPolicy) i tylko dla akredytowanego agenta.
export async function promoteAgent(
  deps: SetPolicyDeps & { accreditations: AccreditationRepo },
  req: SetPolicyRequest,
): Promise<SetPolicyResult> {
  if (req.scope === 'agent' && req.targetId !== null) {
    const current = (await deps.reader.get(req.scope, req.targetId))?.effectiveAutonomy ?? 1;
    if (req.effectiveAutonomy > current) {
      const acc = await requireAccreditation(deps.accreditations, req.targetId, req.correlationId);
      if (!acc.ok) return { ok: false, error: acc.error };
    }
  }
  return setPolicy(deps, req);
}
