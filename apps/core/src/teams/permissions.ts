import { createError, type ActionableError } from '@acos/contracts';
import { requireAccreditation, type AccreditationRepo } from '../agents/accreditation.js';

// M2-T06: uprawnienia zespolu jako przeciecie uprawnien czlonkow; agent nigdy ponad manifestem.

export interface TeamMember {
  personId: string;
  kind: 'human' | 'agent';
  role: 'lead' | 'member';
  /** Uprawnienia nadane czlonkowi (z karty stanowiskowej / roli). */
  permissions: readonly string[];
  /** Uprawnienia z manifestu agenta (gorny limit); brak manifestu = brak uprawnien. */
  manifestPermissions?: readonly string[];
}

/** Przeciecie wielu zbiorow; wynik bez duplikatow, posortowany. Pusta lista zbiorow = pusty wynik. */
export function intersectPermissions(sets: readonly (readonly string[])[]): string[] {
  const [first, ...rest] = sets;
  if (first === undefined) return [];
  let acc = new Set(first);
  for (const s of rest) {
    const other = new Set(s);
    acc = new Set([...acc].filter((p) => other.has(p)));
  }
  return [...acc].sort();
}

export function effectiveMemberPermissions(m: TeamMember): string[] {
  if (m.kind === 'human') return intersectPermissions([m.permissions]);
  return intersectPermissions([m.permissions, m.manifestPermissions ?? []]);
}

export function teamPermissions(members: readonly TeamMember[]): string[] {
  return intersectPermissions(members.map(effectiveMemberPermissions));
}

export type AssignResult = { ok: true } | { ok: false; error: ActionableError };

/** Zadanie mozna przypisac czlowiekowi lub agentowi z aktywna akredytacja (M2-T03). */
export async function assignTaskToMember(
  deps: { accreditations: AccreditationRepo },
  assignee: TeamMember,
  correlationId: string,
): Promise<AssignResult> {
  if (assignee.kind === 'human') return { ok: true };
  const acc = await requireAccreditation(deps.accreditations, assignee.personId, correlationId);
  if (!acc.ok) {
    return {
      ok: false,
      error: createError({
        code: 'AGENT_NOT_ACCREDITED',
        message: `Zadanie odrzucone: agent ${assignee.personId} nie ma aktywnej akredytacji.`,
        correlation_id: correlationId,
      }),
    };
  }
  return { ok: true };
}
