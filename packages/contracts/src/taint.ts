import { z } from 'zod';

export const TaintLevelSchema = z.enum(['trusted', 'internal', 'untrusted']);
export type TaintLevel = z.infer<typeof TaintLevelSchema>;

const RANK: Record<TaintLevel, number> = { untrusted: 0, internal: 1, trusted: 2 };

/** Najnizszy poziom zaufania posrod wejsc; brak wejsc = untrusted (fail-safe). */
export function deriveTaint(inputs: readonly TaintLevel[]): TaintLevel {
  let lowest: TaintLevel | undefined;
  for (const level of inputs) {
    if (lowest === undefined || RANK[level] < RANK[lowest]) lowest = level;
  }
  return lowest ?? 'untrusted';
}

/** Poziom zaufania pojedynczego zrodla wg prefiksu. */
export function classifyTaintSource(src: string): TaintLevel {
  if (src.startsWith('human:')) return 'trusted';
  if (src.startsWith('system:') || src.startsWith('agent:')) return 'internal';
  return 'untrusted';
}
