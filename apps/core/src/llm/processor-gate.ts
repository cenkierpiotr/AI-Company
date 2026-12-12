import { createError } from '@acos/contracts';
import { LlmError, type LlmProviderName } from './types.js';

export interface ProcessorEntry {
  provider: LlmProviderName;
  dpa_signed_at: string | null;
  scope?: string;
}

/** Dostawca lokalny (Ollama) nie powierza danych podmiotowi trzeciemu. */
const LOCAL_PROVIDERS: ReadonlySet<LlmProviderName> = new Set(['ollama']);

export function isProviderAllowed(args: {
  provider: LlmProviderName;
  piiDetected: boolean;
  processors: readonly ProcessorEntry[];
}): boolean {
  if (!args.piiDetected || LOCAL_PROVIDERS.has(args.provider)) return true;
  return args.processors.some((p) => p.provider === args.provider && p.dpa_signed_at !== null && p.dpa_signed_at !== '');
}

/** Bramka umów powierzenia: PII nie wychodzi do dostawcy bez podpisanego DPA. */
export function checkProcessorGate(args: {
  provider: LlmProviderName;
  piiDetected: boolean;
  processors: readonly ProcessorEntry[];
}): void {
  if (isProviderAllowed(args)) return;
  throw new LlmError(
    createError({
      code: 'PROCESSOR_NOT_AUTHORIZED',
      message: `Prompt z danymi osobowymi nie może trafić do dostawcy ${args.provider} bez umowy powierzenia.`,
      correlation_id: 'llm-gate',
    }),
  );
}
