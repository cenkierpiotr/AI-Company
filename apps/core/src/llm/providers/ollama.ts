import { ProviderError, type LlmCallRequest, type LlmCallResult, type LlmProvider } from '../types.js';

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
}

/** Ollama (lokalny, /api/chat). Koszt zerowy; jedyny dostawca dozwolony bez DPA. */
export function ollamaProvider(opts: OllamaOptions): LlmProvider {
  const f = opts.fetchImpl ?? fetch;
  return {
    name: 'ollama',
    async complete(req: LlmCallRequest): Promise<LlmCallResult> {
      const res = await f(`${opts.baseUrl.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: opts.model, messages: req.messages, stream: false }),
      });
      if (!res.ok) throw new ProviderError(res.status, `Ollama HTTP ${res.status}`);
      const body = (await res.json()) as {
        model?: string;
        message?: { content?: string };
        prompt_eval_count?: number;
        eval_count?: number;
      };
      return {
        text: body.message?.content ?? '',
        provider: 'ollama',
        model: body.model ?? opts.model,
        tokensIn: body.prompt_eval_count ?? 0,
        tokensOut: body.eval_count ?? 0,
        costMinor: 0,
        currency: 'PLN',
        latencyMs: 0, // uzupełnia LlmGatewayImpl (zegar instancji)
      };
    },
  };
}
