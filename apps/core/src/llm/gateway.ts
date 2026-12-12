import { createError, SystemClock, type Clock } from '@acos/contracts';
import { safeAttrs, SPAN_KIND, withSpan } from '../telemetry/tracing.js';
import type { LlmBudget } from './budget.js';
import type { LlmCallLog, LlmCallRow } from './call-log.js';
import { isProviderAllowed, type ProcessorEntry } from './processor-gate.js';
import { LlmError, ProviderError, type LlmCallRequest, type LlmCallResult, type LlmProvider } from './types.js';

/**
 * Brama LLM (ADR-0005): budżet per agent, bramka umów powierzenia, fallback 429/5xx,
 * zapis każdej próby do llm_calls. Bez LiteLLM.
 */
export class LlmGatewayImpl {
  constructor(
    private readonly opts: {
      /** Kolejność = priorytet fallbacku. */
      providers: LlmProvider[];
      budget: LlmBudget;
      log: LlmCallLog;
      processors: () => Promise<ProcessorEntry[]>;
      clock?: Clock;
    },
  ) {}

  private get clock(): Clock {
    return this.opts.clock ?? new SystemClock();
  }

  /** Span `llm.complete`: tylko agent, model i liczby tokenow (bez promptu i odpowiedzi). */
  complete(req: LlmCallRequest): Promise<LlmCallResult> {
    return withSpan('llm.complete', { kind: SPAN_KIND.CLIENT, attributes: { 'acos.agent_id': req.agentId } }, async (span) => {
      const out = await this.completeUntraced(req);
      span.setAttributes(safeAttrs({ 'llm.provider': out.provider, 'llm.model': out.model, 'llm.usage.input': out.tokensIn, 'llm.usage.output': out.tokensOut }));
      return out;
    });
  }

  private async completeUntraced(req: LlmCallRequest): Promise<LlmCallResult> {
    try {
      await this.opts.budget.consume(req.agentId);
      await this.opts.budget.assertWithinLimits(req.agentId);
    } catch (e) {
      await this.record(req, 'budget_exceeded', 'none', 0, 0, 0, 0);
      throw e;
    }

    const processors = await this.opts.processors();
    let gateBlocked = false;
    for (const provider of this.opts.providers) {
      if (!isProviderAllowed({ provider: provider.name, piiDetected: req.piiDetected, processors })) {
        gateBlocked = true;
        await this.record(req, 'blocked_gate', provider.name, 0, 0, 0, 0);
        continue;
      }
      const started = this.clock.nowMs();
      try {
        const out = await provider.complete(req);
        await this.opts.budget.recordUsage(out.tokensIn + out.tokensOut, out.costMinor);
        await this.record(req, 'ok', provider.name, out.tokensIn, out.tokensOut, out.costMinor, out.latencyMs, out.model);
        return out;
      } catch (e) {
        const latency = this.clock.nowMs() - started;
        if (isFallbackable(e)) {
          await this.record(req, 'fallback', provider.name, 0, 0, 0, latency);
          continue;
        }
        await this.record(req, 'error', provider.name, 0, 0, 0, latency);
        throw e;
      }
    }

    // Bramka zablokowała wszystkich dostawców dopuszczalnych dla PII: to błąd polityki, nie awaria.
    if (gateBlocked && req.piiDetected) {
      throw new LlmError(
        createError({
          code: 'PROCESSOR_NOT_AUTHORIZED',
          message: 'Prompt z danymi osobowymi nie może trafić do żadnego dostępnego dostawcy bez umowy powierzenia.',
          correlation_id: req.agentId,
        }),
      );
    }
    throw new LlmError(
      createError({ code: 'UNAVAILABLE', message: 'Żaden dostawca LLM nie odpowiedział.', correlation_id: req.agentId }),
    );
  }

  private async record(
    req: LlmCallRequest,
    status: LlmCallRow['status'],
    provider: LlmCallRow['provider'] | 'none',
    tokensIn: number,
    tokensOut: number,
    costMinor: number,
    latencyMs: number,
    model = '',
  ): Promise<void> {
    if (provider === 'none') return; // budżet przerwał przed wyborem dostawcy: brak wiersza z dostawcą
    await this.opts.log.append({
      agentId: req.agentId,
      provider,
      model,
      tokensIn,
      tokensOut,
      costMinor,
      latencyMs,
      taint: req.taint,
      status,
    });
  }
}

const NET_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);

/** Fallback przy 429/5xx oraz przy awarii sieci/timeoucie dostawcy (fetch rzuca zamiast zwrocic status). 4xx (poza 429) to blad zadania, nie awaria. */
export function isFallbackable(e: unknown): boolean {
  if (e instanceof ProviderError) return e.status === 429 || e.status >= 500;
  if (!(e instanceof Error)) return false;
  if (e.name === 'AbortError' || e.name === 'TimeoutError') return true;
  const code = (e as { code?: unknown }).code ?? (e.cause as { code?: unknown } | undefined)?.code;
  if (typeof code === 'string' && NET_CODES.has(code)) return true;
  return e instanceof TypeError && e.message === 'fetch failed';
}
