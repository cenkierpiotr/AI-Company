import { z } from 'zod';
import { cmdSubject, intentSubject, parseSubject } from './subjects.js';

// Intencje (intent.<domena>.<akcja>) zgłaszają agenci; jedynym producentem cmd.* jest policy-engine.
export const IntentTypeSchema = z
  .string()
  .regex(/^intent\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'Typ intencji ma postać intent.<domena>.<akcja>');
export type IntentType = z.infer<typeof IntentTypeSchema>;

// Rejestr znanych intencji M0. Wszystkie kończą wyłącznie jako szkic (tryb draft).
export const KNOWN_INTENT_TYPES = [
  intentSubject('email', 'draft_reply'),
  intentSubject('email', 'draft_new'),
  intentSubject('payment', 'prepare'),
  intentSubject('task', 'create'),
  // M2-T05: wiadomosc agent->agent/czlowiek tylko przez policy-engine.
  intentSubject('internal', 'send'),
] as const;
export type KnownIntentType = (typeof KNOWN_INTENT_TYPES)[number];

export function isKnownIntent(type: string): type is KnownIntentType {
  return (KNOWN_INTENT_TYPES as readonly string[]).includes(type);
}

export function intentToCmdSubject(type: string): string {
  if (!IntentTypeSchema.safeParse(type).success) throw new Error(`Niepoprawny typ intencji: ${JSON.stringify(type)}`);
  const p = parseSubject(type);
  if (p?.kind !== 'intent') throw new Error(`Niepoprawny typ intencji: ${JSON.stringify(type)}`);
  return cmdSubject(p.scope, p.name);
}

// M0: autonomia zawsze L1 (człowiek zatwierdza każdą akcję).
export const M0_MAX_AUTONOMY = 1;

function assertLevel(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 1 || value > 4) {
    throw new Error(`Poziom autonomii (${label}) musi być liczbą całkowitą 1-4, otrzymano ${String(value)}.`);
  }
}

export function assertM0Autonomy(value: number): void {
  assertLevel(value, 'instancja');
  if (value !== M0_MAX_AUTONOMY) {
    throw new Error(`W M0 dozwolony jest wyłącznie poziom L1, otrzymano L${value}.`);
  }
}

// Efektywna autonomia = min(manifest agenta, ustawienie instancji); w M0 instancja musi być L1.
export function resolveEffectiveAutonomy(manifestMax: number, instanceDefault: number): number {
  assertLevel(manifestMax, 'manifest');
  assertM0Autonomy(instanceDefault);
  return Math.min(manifestMax, instanceDefault);
}
