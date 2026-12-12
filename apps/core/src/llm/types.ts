import type { ActionableError } from '@acos/contracts';

export type LlmProviderName = 'codix' | 'gemini' | 'ollama' | 'anthropic';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmCallRequest {
  agentId: string;
  taskId?: string;
  messages: LlmMessage[];
  taint: 'trusted' | 'internal' | 'untrusted';
  piiDetected: boolean;
}

export interface LlmCallResult {
  text: string;
  provider: LlmProviderName;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMinor: number;
  currency: 'PLN';
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: LlmProviderName;
  complete(req: LlmCallRequest): Promise<LlmCallResult>;
}

/** Błąd dostawcy HTTP; status 429 i >=500 uruchamiają fallback. */
export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Błąd bramy niesiony jako Actionable Error (kod z ERROR_CATALOG). */
export class LlmError extends Error {
  constructor(readonly actionable: ActionableError) {
    super(actionable.message);
    this.name = 'LlmError';
  }
}
