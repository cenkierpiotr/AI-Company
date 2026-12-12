import { ApiRequestError } from '../api/client';

// M4-T07: mapowanie odpowiedzi 409 (konflikt wersji z diffem pol) i 423 (blokada) na model widoku.

export interface FieldDiffView {
  field: string;
  current: string | undefined;
  attempted: string;
}

export type CanvasOutcome =
  | { kind: 'conflict'; currentVersion: number; diff: FieldDiffView[] }
  | { kind: 'locked'; lockedBy: string }
  | { kind: 'error'; message: string };

export function interpretCanvasError(err: unknown): CanvasOutcome {
  if (err instanceof ApiRequestError) {
    const e = err.error;
    const body = (err.body ?? {}) as Record<string, unknown>;
    if (e.status === 409) {
      const diff = Array.isArray(body['diff']) ? (body['diff'] as FieldDiffView[]).filter((d) => d && typeof d.field === 'string') : [];
      const cv = body['current_version'];
      return { kind: 'conflict', currentVersion: typeof cv === 'number' ? cv : 0, diff };
    }
    if (e.status === 423) {
      const lb = body['locked_by'];
      return { kind: 'locked', lockedBy: typeof lb === 'string' ? lb : 'inny edytor' };
    }
    return { kind: 'error', message: `${e.message} ${e.hint}` };
  }
  return { kind: 'error', message: err instanceof Error ? err.message : 'Nie udało się zapisać zmian.' };
}

// Rozwiazanie konfliktu: "mine" zachowuje moje wartosci pola, "theirs" (domyslnie) przyjmuje aktualne.
export function resolveConflict(mine: Record<string, string>, diff: FieldDiffView[], choices: Record<string, 'mine' | 'theirs'>): Record<string, string> {
  const out = { ...mine };
  for (const d of diff) {
    if ((choices[d.field] ?? 'theirs') === 'theirs') {
      if (d.current === undefined) delete out[d.field];
      else out[d.field] = d.current;
    }
  }
  return out;
}

export function lockRemainingSec(lockExpiresAt: string | null, now: Date): number {
  if (!lockExpiresAt) return 0;
  return Math.max(0, Math.ceil((new Date(lockExpiresAt).getTime() - now.getTime()) / 1000));
}
