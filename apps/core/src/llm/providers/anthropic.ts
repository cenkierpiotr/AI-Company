import type { PriceBook } from '../pricing.js';
import { ProviderError, type LlmCallRequest, type LlmCallResult, type LlmProvider } from '../types.js';

export interface AnthropicOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  maxTokens?: number;
  costPerTokenMinor?: number;
  pricing?: PriceBook;
}

/** Anthropic Messages API. Klucz idzie w nagłówku; wywołanie przechodzi przez bramę rdzenia (llm_calls, budżet, DPA). */
export function anthropicProvider(opts: AnthropicOptions): LlmProvider {
  const f = opts.fetchImpl ?? fetch;
  return {
    name: 'anthropic',
    async complete(req: LlmCallRequest): Promise<LlmCallResult> {
      const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const messages = req.messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }));
      const res = await f(`${opts.baseUrl.replace(/\/$/, '')}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': opts.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: opts.model, max_tokens: opts.maxTokens ?? 4096, ...(system ? { system } : {}), messages }),
      });
      if (!res.ok) throw new ProviderError(res.status, `Anthropic HTTP ${res.status}`);
      const body = (await res.json()) as {
        model?: string;
        content?: Array<{ type?: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const tokensIn = body.usage?.input_tokens ?? 0;
      const tokensOut = body.usage?.output_tokens ?? 0;
      const model = body.model ?? opts.model;
      return {
        text: (body.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join(''),
        provider: 'anthropic',
        model,
        tokensIn,
        tokensOut,
        costMinor: opts.pricing ? opts.pricing.costMinor(model, tokensIn, tokensOut) : (tokensIn + tokensOut) * (opts.costPerTokenMinor ?? 0),
        currency: 'PLN',
        latencyMs: 0, // uzupełnia LlmGatewayImpl (zegar instancji)
      };
    },
  };
}
