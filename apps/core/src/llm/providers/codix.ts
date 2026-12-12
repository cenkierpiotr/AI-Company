import type { PriceBook } from '../pricing.js';
import { ProviderError, type LlmCallRequest, type LlmCallResult, type LlmProvider } from '../types.js';

export interface CodixOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  costPerTokenMinor?: number;
  /** Cennik per model; ma pierwszeństwo przed costPerTokenMinor. */
  pricing?: PriceBook;
}

/** codiX (OpenAI-kompatybilny endpoint /v1/chat/completions). */
export function codixProvider(opts: CodixOptions): LlmProvider {
  const f = opts.fetchImpl ?? fetch;
  return {
    name: 'codix',
    async complete(req: LlmCallRequest): Promise<LlmCallResult> {
      const res = await f(`${opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model: opts.model,
          messages: req.messages,
        }),
      });
      if (!res.ok) throw new ProviderError(res.status, `codiX HTTP ${res.status}`);
      const body = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const tokensIn = body.usage?.prompt_tokens ?? 0;
      const tokensOut = body.usage?.completion_tokens ?? 0;
      return {
        text: body.choices?.[0]?.message?.content ?? '',
        provider: 'codix',
        model: body.model ?? opts.model,
        tokensIn,
        tokensOut,
        costMinor: opts.pricing ? opts.pricing.costMinor(body.model ?? opts.model, tokensIn, tokensOut) : (tokensIn + tokensOut) * (opts.costPerTokenMinor ?? 0),
        currency: 'PLN',
        latencyMs: 0, // uzupełnia LlmGatewayImpl (zegar instancji)
      };
    },
  };
}
