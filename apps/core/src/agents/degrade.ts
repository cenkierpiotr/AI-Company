import type { Clock } from '@acos/contracts';
import { degradeAutonomy, type DegradeDeps } from '../policy/degrade.js';
import { suspendAccreditation, type AccreditationRepo } from './accreditation.js';

// Degradacja agenta po przekroczeniu progu odrzuceni: natychmiast, tylko w dol (ADR-0007).
// Sama zmiana poziomu idzie przez policy/degrade.ts (jedyna sciezka w dol).
export interface DegradeOnRejectionsInput {
  agentId: string;
  rejected: number;
  total: number;
  minSample?: number;
  threshold?: number;
  incidentId?: string;
}

export type DegradeOnRejectionsResult = { degraded: false } | { degraded: true; policyChanged: boolean; suspended: number };

export async function degradeOnRejections(
  deps: DegradeDeps & { accreditations: AccreditationRepo; clock: Clock },
  input: DegradeOnRejectionsInput,
): Promise<DegradeOnRejectionsResult> {
  const minSample = input.minSample ?? 10;
  const threshold = input.threshold ?? 0.3;
  if (!Number.isInteger(input.rejected) || input.rejected < 0) throw new Error('rejected musi byc liczba calkowita >= 0.');
  if (!Number.isInteger(input.total) || input.total < 0) throw new Error('total musi byc liczba calkowita >= 0.');
  if (input.rejected > input.total) throw new Error('rejected nie moze przekraczac total.');

  if (input.total < minSample || input.rejected / input.total <= threshold) return { degraded: false };

  const hadPolicy = (await deps.reader.get('agent', input.agentId)) !== null;
  const result = await degradeAutonomy(deps, {
    scope: 'agent',
    targetId: input.agentId,
    toLevel: 1,
    trigger: 'rejection_threshold',
    ...(input.incidentId ? { incidentId: input.incidentId } : {}),
    reason: 'Przekroczony prog odrzuceni.',
  });
  // Brak wiersza polityki agenta: degradacja jest no-op, wiec zawieszamy akredytacje (fail safe).
  const suspended = hadPolicy
    ? 0
    : await suspendAccreditation(
        { repo: deps.accreditations, audit: deps.audit, clock: deps.clock },
        { agentId: input.agentId, trigger: 'rejection_threshold', ...(input.incidentId ? { correlationId: input.incidentId } : {}) },
      );
  return { degraded: true, policyChanged: result.changed, suspended };
}
