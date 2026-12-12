import type { PriceBook } from '../pricing.js';
import { ProviderError, type LlmCallRequest, type LlmCallResult, type LlmProvider } from '../types.js';

export interface GeminiOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  costPerTokenMinor?: number;
  /** Cennik per model; ma pierwszeństwo przed costPerTokenMinor. */
  pricing?: PriceBook;
}

/** Gemini generateContent (REST). Klucz idzie w nagłówku, nie w URL. */
export function geminiProvider(opts: GeminiOptions): LlmProvider {
  const f = opts.fetchImpl ?? fetch;
  return {
    name: 'gemini',
    async complete(req: LlmCallRequest): Promise<LlmCallResult> {
      const system = req.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const contents = req.messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
      const url = `${opts.baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(opts.model)}:generateContent`;
      const res = await f(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents,
        }),
      });
      if (!res.ok) throw new ProviderError(res.status, `Gemini HTTP ${res.status}`);
      const body = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const tokensIn = body.usageMetadata?.promptTokenCount ?? 0;
      const tokensOut = body.usageMetadata?.candidatesTokenCount ?? 0;
      return {
        text: (body.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
        provider: 'gemini',
        model: opts.model,
        tokensIn,
        tokensOut,
        costMinor: opts.pricing ? opts.pricing.costMinor(opts.model, tokensIn, tokensOut) : (tokensIn + tokensOut) * (opts.costPerTokenMinor ?? 0),
        currency: 'PLN',
        latencyMs: 0, // uzupełnia LlmGatewayImpl (zegar instancji)
      };
    },
  };
}
