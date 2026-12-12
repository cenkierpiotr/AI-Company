import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { RegexPiiDetector } from '@acos/guardrails';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { LlmGatewayImpl } from './gateway.js';
import { LlmError } from './types.js';
import type { AdminIdentity } from '../safety/routes.js';

type Env = Record<string, string | undefined>;

/**
 * Trasa bramy LLM rdzenia (budzet, bramka DPA, llm_calls): jawne 1/0 rozstrzyga; bez ustawienia wlaczona gdy rdzen ma
 * skonfigurowanego dostawce (LLM_OLLAMA_URL, LLM_CODIX_*, LLM_GEMINI_*), bo wtedy worker kieruje ruch przez nia.
 */
export const isCoreLlmGatewayEnabled = (env: Env): boolean => {
  const v = env['ACOS_LLM_CORE_GATEWAY_ENABLED']?.trim();
  if (v === '1') return true;
  if (v === '0') return false;
  return Boolean(env['LLM_OLLAMA_URL'] || (env['LLM_CODIX_URL'] && env['LLM_CODIX_API_KEY']) || (env['LLM_GEMINI_URL'] && env['LLM_GEMINI_API_KEY']) || (env['LLM_ANTHROPIC_API_KEY'] && env['LLM_ANTHROPIC_MODEL']));
};

export interface LlmCompleteRouteDeps {
  gateway: Pick<LlmGatewayImpl, 'complete'>;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
  /** Token serwisowy agenta (worker): dozwolony wylacznie dla wlasnego agent_id. */
  authenticateService?: (req: FastifyRequest) => Promise<{ agentId: string } | undefined>;
  /** Detektor PII (domyslnie regex); wynik steruje bramka umow powierzenia. */
  detect?: (text: string) => boolean;
}

const Body = z.strictObject({
  agent_id: z.string().min(1).max(200),
  task_id: z.string().min(1).max(200).optional(),
  taint: z.enum(['trusted', 'internal', 'untrusted']).default('untrusted'),
  messages: z
    .array(z.strictObject({ role: z.enum(['system', 'user', 'assistant']), content: z.string().min(1).max(50_000) }))
    .min(1)
    .max(50),
});

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

/**
 * POST /api/v1/llm/complete (admin): jedyny kanal, ktorym brama LLM rdzenia (LlmGatewayImpl) jest wywolywana.
 * piiDetected liczy serwer, nie klient; bez podpisanego DPA prompt z PII nie trafia do dostawcy zewnetrznego.
 */
export function registerLlmCompleteRoute(app: FastifyInstance, deps: LlmCompleteRouteDeps): void {
  const detector = new RegexPiiDetector();
  const detect = deps.detect ?? ((t: string) => detector.detect(t).length > 0);
  app.post('/api/v1/llm/complete', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    const svc = who ? undefined : await deps.authenticateService?.(req);
    if (!who && !svc) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who && who.role !== 'admin') return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    const p = Body.safeParse(req.body);
    if (!p.success) return send(reply, createError({ code: 'VALIDATION_FAILED', message: 'Niepoprawne żądanie LLM.', correlation_id: cid }));
    if (svc && svc.agentId !== p.data.agent_id) return send(reply, createError({ code: 'FORBIDDEN', message: 'Token agenta pozwala wywoływać LLM tylko we własnym imieniu.', correlation_id: cid }));
    const piiDetected = p.data.messages.some((m) => detect(m.content));
    try {
      const out = await deps.gateway.complete({
        agentId: p.data.agent_id,
        ...(p.data.task_id ? { taskId: p.data.task_id } : {}),
        messages: p.data.messages,
        taint: p.data.taint,
        piiDetected,
      });
      return reply.code(200).send({ text: out.text, provider: out.provider, model: out.model, tokens_in: out.tokensIn, tokens_out: out.tokensOut, cost_minor: out.costMinor, currency: out.currency });
    } catch (e) {
      if (e instanceof LlmError) return send(reply, { ...e.actionable, correlation_id: cid } as ActionableError);
      throw e;
    }
  });
}
