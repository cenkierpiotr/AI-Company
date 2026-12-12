// M2-T01: przypisania do stanowisk i profil agenta jako pracownika (czysta logika).

export interface PositionAssignment {
  id: string;
  personId: string;
  positionId: string;
  fromDate: string; // YYYY-MM-DD
  toDate: string | null;
}

export type AssignmentErrorCode = 'INVALID_RANGE' | 'OVERLAP';

export class AssignmentError extends Error {
  constructor(
    readonly code: AssignmentErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AssignmentError';
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateAssignment(
  existing: readonly PositionAssignment[],
  candidate: Omit<PositionAssignment, 'id'>,
): void {
  const { personId, positionId, fromDate, toDate } = candidate;
  if (!DATE_RE.test(fromDate)) throw new AssignmentError('INVALID_RANGE', `Zły format from_date: ${fromDate}`);
  if (toDate !== null && !DATE_RE.test(toDate)) {
    throw new AssignmentError('INVALID_RANGE', `Zły format to_date: ${toDate}`);
  }
  if (toDate !== null && toDate < fromDate) {
    throw new AssignmentError('INVALID_RANGE', `to_date (${toDate}) wcześniejsza niż from_date (${fromDate})`);
  }
  for (const a of existing) {
    if (a.personId !== personId || a.positionId !== positionId) continue;
    const startsBeforeOtherEnds = a.toDate === null || fromDate <= a.toDate;
    const otherStartsBeforeEnds = toDate === null || a.fromDate <= toDate;
    if (startsBeforeOtherEnds && otherStartsBeforeEnds) {
      throw new AssignmentError('OVERLAP', `Nakładające się przypisanie osoby ${personId} do stanowiska ${positionId}`);
    }
  }
}

export function activeAssignments(list: readonly PositionAssignment[], onDate: string): PositionAssignment[] {
  return list.filter((a) => a.fromDate <= onDate && (a.toDate === null || onDate <= a.toDate));
}

export interface AgentWorkerProfile {
  agentId: string;
  accreditationRef: string | null;
}

export function isAccredited(p: AgentWorkerProfile | undefined): boolean {
  return p !== undefined && p.accreditationRef !== null && p.accreditationRef.trim().length > 0;
}
