import { MAX_DEPTH, createError, type ActionableError } from '@acos/contracts';

// M2-T05: limit glebokosci lancucha przyczynowego (review K6, W1). Twardy sufit to MAX_DEPTH z koperty.
export const DEFAULT_MAX_CAUSATION_DEPTH = MAX_DEPTH;

// Fail closed: brak, niecalkowita lub spoza 1..MAX_DEPTH wartosc ustawienia daje twardy sufit, nigdy wiecej.
export function effectiveMaxDepth(configured: unknown): number {
  if (typeof configured !== 'number' || !Number.isInteger(configured)) return DEFAULT_MAX_CAUSATION_DEPTH;
  if (configured < 1) return DEFAULT_MAX_CAUSATION_DEPTH;
  return Math.min(configured, DEFAULT_MAX_CAUSATION_DEPTH);
}

export const childDepth = (parentDepth: number): number => parentDepth + 1;

export type DepthCheck = { ok: true } | { ok: false; error: ActionableError };

// Wiadomosc o glebokosci > max jest odrzucana (lancuch o glebokosci 6 przy limicie 5).
export function checkCausationDepth(depth: number, max: number, correlationId: string): DepthCheck {
  if (Number.isInteger(depth) && depth >= 0 && depth <= max) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'DEPTH_EXCEEDED',
      message: `Glebokosc lancucha przyczynowego ${String(depth)} przekracza limit ${String(max)}; kolejka wstrzymana.`,
      correlation_id: correlationId,
    }),
  };
}
