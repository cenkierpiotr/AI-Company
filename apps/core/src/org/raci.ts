import { createError, type ActionableError } from '@acos/contracts';

// M2-T02: macierz RACI jako dane + walidator aktywacji procesu.
// PositionDirectory to wlasna, minimalna abstrakcja nad modelem organizacji z M2-T01.

export type RaciRole = 'R' | 'A' | 'C' | 'I';
export type HolderKind = 'human' | 'agent';

export interface RaciEntry {
  processDefId: string;
  positionId: string;
  role: RaciRole;
}

export interface PositionDirectory {
  kindOf(positionId: string): HolderKind | null;
}

export interface ProcessRaciInput {
  processDefId: string;
  requiresHumanSignature: boolean;
  entries: RaciEntry[];
}

const VALID_ROLES: readonly string[] = ['R', 'A', 'C', 'I'];

export type RaciResult = { ok: true; error?: undefined } | { ok: false; error: ActionableError };

export function validateRaci(input: ProcessRaciInput, dir: PositionDirectory): RaciResult {
  const errors: { field: string; message: string }[] = [];
  const own: RaciEntry[] = [];

  for (const entry of input.entries) {
    if (entry.processDefId !== input.processDefId) {
      errors.push({ field: 'entries', message: `Wpis dla procesu ${entry.processDefId} nie nalezy do ${input.processDefId}.` });
      continue;
    }
    if (!VALID_ROLES.includes(entry.role)) {
      errors.push({ field: 'entries', message: `Nieprawidlowa rola ${String(entry.role)}; dozwolone R, A, C, I.` });
      continue;
    }
    if (dir.kindOf(entry.positionId) === null) {
      errors.push({ field: 'entries', message: `Nieznana pozycja ${entry.positionId}.` });
      continue;
    }
    own.push(entry);
  }

  const rs = own.filter((e) => e.role === 'R');
  const as = own.filter((e) => e.role === 'A');
  if (rs.length === 0) errors.push({ field: 'R', message: 'Brak roli R (wykonawca).' });
  if (as.length === 0) errors.push({ field: 'A', message: 'Brak roli A (wlasciciel).' });
  if (as.length > 1) errors.push({ field: 'A', message: `Dokladnie jedna rola A, znaleziono ${as.length}.` });
  if (input.requiresHumanSignature && as.some((a) => dir.kindOf(a.positionId) === 'agent')) {
    errors.push({ field: 'A', message: 'Agent nie moze byc A dla procesu z podpisem czlowieka.' });
  }

  if (errors.length === 0) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'RACI_INVALID',
      message: `Macierz RACI procesu ${input.processDefId} jest nieprawidlowa (${errors.length} naruszen).`,
      correlation_id: input.processDefId,
      field_errors: errors,
    }),
  };
}

// Uzywane przy aktywacji procesu: null gdy mozna aktywowac.
export function assertProcessActivatable(input: ProcessRaciInput, dir: PositionDirectory): ActionableError | null {
  const r = validateRaci(input, dir);
  return r.ok ? null : r.error;
}

export interface RaciMatrix {
  processes: string[];
  positions: string[];
  cells: Record<string, Record<string, RaciRole[]>>;
}

export function raciMatrix(entries: RaciEntry[]): RaciMatrix {
  const processes = [...new Set(entries.map((e) => e.processDefId))].sort();
  const positions = [...new Set(entries.map((e) => e.positionId))].sort();
  const cells: Record<string, Record<string, RaciRole[]>> = {};
  for (const p of processes) {
    const row: Record<string, RaciRole[]> = {};
    for (const pos of positions) row[pos] = [];
    cells[p] = row;
  }
  for (const e of entries) cells[e.processDefId]![e.positionId]!.push(e.role);
  for (const p of processes) for (const pos of positions) cells[p]![pos]!.sort();
  return { processes, positions, cells };
}
