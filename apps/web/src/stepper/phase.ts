// Fazy poznawcze steppera (M1-T10): mapa surowych kroków agenta na etap pracy widoczny w UI.
// Czysta funkcja (bez React): testowalna osobno, komponent tylko renderuje wynik.

export type StepKind = 'tool_call' | 'final' | 'error';

export interface StepItem {
  seq: number;
  kind: StepKind;
  label: string;
  tool?: string;
  ts?: string;
}

/** Cztery fazy pracy agenta poznawczej, po polsku (etykiety widoczne w UI). */
export const PHASES = ['odczyt', 'analiza', 'szkic', 'oczekiwanie na człowieka'] as const;
export type Phase = (typeof PHASES)[number] | 'błąd';

/**
 * Faza bieżąca z listy kroków (uporządkowanej po seq):
 * - brak kroków albo sam odczyt = "odczyt" (pierwszy tool_call czyta kontekst),
 * - kolejne tool_call = "analiza",
 * - final = szkic gotowy, agent czeka na człowieka = "oczekiwanie na człowieka",
 * - error = "błąd" (ostatni krok wygrywa).
 */
export function stepPhase(steps: StepItem[]): Phase {
  const last = steps.at(-1);
  if (!last) return 'odczyt';
  if (last.kind === 'error') return 'błąd';
  if (last.kind === 'final') return 'oczekiwanie na człowieka';
  // Narzędzia tworzące szkic (draft/write/compose/szkic) oznaczają fazę szkicu.
  if (last.tool && /^(draft|write|compose|szkic)/i.test(last.tool)) return 'szkic';
  // tool_call: pierwszy to odczyt kontekstu, każdy kolejny to analiza.
  const toolCalls = steps.filter((s) => s.kind === 'tool_call').length;
  return toolCalls <= 1 ? 'odczyt' : 'analiza';
}

/** Kroki uporządkowane rosnąco po seq (SSE może dostarczyć je w dowolnej kolejności). */
export function sortSteps(steps: StepItem[]): StepItem[] {
  return [...steps].sort((a, b) => a.seq - b.seq);
}
