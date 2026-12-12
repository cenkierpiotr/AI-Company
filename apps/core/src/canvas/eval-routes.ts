import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import { PromptChangeError } from './eval-feedback.js';
import type { RegressionRunner } from './regression-runner.js';
import type { Approver, EvalCorrection, PromptChange } from './eval-feedback.js';

// W19: trasy korekt eval i bramki zmian promptow. Ksztalty odpowiedzi zgodne z apps/web/src/eval/model.ts.
// Zasada no-auto-promotion: aktywacja tylko po zielonej regresji i zatwierdzeniu czlowieka (sprawdza bramka).

export interface EvalRouteIdentity {
  id: string;
  role: string;
}

export interface EvalCorrectionReader {
  list(): Promise<EvalCorrection[]> | EvalCorrection[];
}

export interface PromptChangePort {
  list(): Promise<PromptChange[]> | PromptChange[];
  get(id: string): Promise<PromptChange | undefined> | PromptChange | undefined;
  recordRegression(id: string, r: { passed: boolean }): Promise<void> | void;
  approve(id: string, by: Approver): Promise<void> | void;
  activate(id: string): Promise<PromptChange> | PromptChange;
}

export interface EvalRouteDeps {
  corrections: EvalCorrectionReader;
  changes: PromptChangePort;
  /** Uruchamia regresje M2-T06 dla zmiany; brak = trasa regresji zwraca 503 (nie udaje zielonego wyniku). */
  runRegression?: (change: PromptChange) => Promise<{ passed: boolean }>;
  /** Runner regresji W20; ma pierwszenstwo przed runRegression. */
  regressionRunner?: RegressionRunner;
  /** Wylacznie czlowiek (Bearer agenta odpada). */
  authenticate(req: FastifyRequest): Promise<EvalRouteIdentity | undefined>;
}

const IdParam = z.object({ id: z.string().uuid() }).strict();
const ALLOWED_ROLES = ['admin', 'compliance'];

export const correctionView = (c: EvalCorrection) => ({
  id: c.id,
  entity: c.entity,
  before_hash: c.beforeHash,
  after_hash: c.afterHash,
  reason_code: c.reasonCode,
  usable_for_eval: c.usableForEval,
});

export const promptChangeView = (c: PromptChange) => ({
  id: c.id,
  prompt_id: c.promptId,
  new_hash: c.newHash,
  proposed_by: c.proposedBy,
  status: c.status,
  regression_passed: c.regressionPassed,
  approved_by: c.approvedBy,
});

export function registerEvalRoutes(app: FastifyInstance, deps: EvalRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<EvalRouteIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (!ALLOWED_ROLES.includes(who.role)) {
      sendError(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin lub compliance.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/eval/corrections', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const rows = await deps.corrections.list();
    return reply.code(200).send({ corrections: rows.map(correctionView) });
  });

  app.get('/api/v1/prompt-changes', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const rows = await deps.changes.list();
    return reply.code(200).send({ changes: rows.map(promptChangeView) });
  });

  type Action = 'regression' | 'approve' | 'activate';
  const act = (action: Action) => async (req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const p = IdParam.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator zmiany.', p.error.issues);
    const id = p.data.id;
    const found = await deps.changes.get(id);
    if (!found) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Brak zmiany promptu.', correlation_id: cid }));
    try {
      if (action === 'regression') {
        const runner = deps.regressionRunner;
        const run = runner ? (c: PromptChange) => runner.run(c) : deps.runRegression;
        if (!run) {
          return sendError(reply, createError({ code: 'UNAVAILABLE', message: 'Runner regresji nie jest skonfigurowany.', correlation_id: cid }));
        }
        const r = await run(found);
        await deps.changes.recordRegression(id, { passed: r.passed });
      } else if (action === 'approve') {
        await deps.changes.approve(id, { kind: 'human', id: who.id });
      } else {
        await deps.changes.activate(id);
      }
    } catch (e) {
      if (e instanceof PromptChangeError) {
        return sendError(reply, createError({ code: 'CONFLICT', message: e.message, correlation_id: cid }));
      }
      throw e;
    }
    const after = await deps.changes.get(id);
    return reply.code(200).send(after ? promptChangeView(after) : {});
  };

  app.post('/api/v1/prompt-changes/:id/regression', act('regression'));
  app.post('/api/v1/prompt-changes/:id/approve', act('approve'));
  app.post('/api/v1/prompt-changes/:id/activate', act('activate'));
}
