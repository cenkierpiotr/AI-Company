import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LlmBudget } from './budget.js';
import type { AdminIdentity } from '../safety/routes.js';

export interface LlmBudgetRouteDeps {
  budget: LlmBudget;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

/** GET /api/v1/llm/budget (admin): zużycie i limity LLM (dzień/miesiąc, Europe/Warsaw). */
export function registerLlmBudgetRoute(app: FastifyInstance, deps: LlmBudgetRouteDeps): void {
  app.get('/api/v1/llm/budget', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.role !== 'admin') return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    const usage = await deps.budget.usage();
    return reply.code(200).send({
      usage,
      limits: {
        calls_per_agent_per_day: deps.budget.maxCallsPerAgentPerDay,
        ...(deps.budget.limits
          ? {
              daily_tokens: deps.budget.limits.dailyTokens,
              monthly_tokens: deps.budget.limits.monthlyTokens,
              daily_cost_minor: deps.budget.limits.dailyCostMinor,
              monthly_cost_minor: deps.budget.limits.monthlyCostMinor,
            }
          : {}),
      },
      currency: 'PLN',
    });
  });
}
