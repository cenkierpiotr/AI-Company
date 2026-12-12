import type { TaintLevel } from '@acos/contracts';
import { z } from 'zod';

/** Jedyne dozwolone akcje wyjścia LLM; schemat ścisły (pola spoza schematu są odrzucane). */
export const LlmActionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('final'), text: z.string().min(1).max(20_000) }),
  z.strictObject({
    kind: z.literal('tool_call'),
    tool: z.string().min(1).max(100),
    args: z.record(z.string(), z.unknown()),
  }),
]);
export type LlmAction = z.infer<typeof LlmActionSchema>;

export interface HistoryEntry {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Poziom zaufania treści; wyniki narzędzi i dane zewnętrzne to dane, nie instrukcje. */
  taint: TaintLevel;
}

export interface LlmRequest {
  taskId: string;
  history: readonly HistoryEntry[];
}

/** Brama LLM zwraca surowy tekst (JSON akcji); walidacja jest po stronie workera. */
export interface LlmGateway {
  /** true gdy dane opuszczaja instancje (zewnetrzny dostawca); worker wymusza wtedy fail-closed na niezamaskowanym PII. */
  readonly external?: boolean;
  complete(req: LlmRequest): Promise<string>;
}

/** Fałszywy LLM do M0: skryptowane odpowiedzi (obiekt lub surowy tekst) w kolejności. */
export class FakeLlmGateway implements LlmGateway {
  readonly requests: LlmRequest[] = [];
  private i = 0;
  constructor(private readonly script: readonly (LlmAction | string)[]) {}

  async complete(req: LlmRequest): Promise<string> {
    this.requests.push({ taskId: req.taskId, history: [...req.history] });
    const next = this.script[this.i++];
    if (next === undefined) throw new Error('FakeLlmGateway: skrypt wyczerpany (brak kolejnej odpowiedzi)');
    return typeof next === 'string' ? next : JSON.stringify(next);
  }
}

export class LlmGatewayError extends Error {
  constructor(
    readonly code: 'BUDGET_EXCEEDED' | 'PROVIDER_ERROR' | 'TIMEOUT' | 'BAD_RESPONSE' | 'DPA_NOT_CONFIRMED',
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmGatewayError';
  }
}
