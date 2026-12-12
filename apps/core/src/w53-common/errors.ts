// W53: wspolny blad domenowy modulow fali 53 (kody mapowane na HTTP w routes.ts).
export type DomainErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';

export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

/** Decyzje, podpisy i zatwierdzenia: wylacznie czlowiek. */
export function requireHuman(actor: Actor, what: string): void {
  if (actor.kind !== 'human') throw new DomainError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Poprawna data kalendarzowa YYYY-MM-DD (odrzuca np. 2026-02-31). */
export function isValidDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function textIn(v: string, min: number, max: number, label: string): string {
  const t = v.trim();
  if (t.length < min || t.length > max) throw new DomainError('INVALID', `${label}: ${min}-${max} znakow.`);
  return t;
}
