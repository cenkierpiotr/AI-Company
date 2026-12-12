import { createError, type AuditSink, type Clock } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { Queryable } from '../safety/counter-store.js';
import {
  BATCH_LIMIT, approveBatch, editFreeRateByProcess, proposeBatch,
  type BatchActor, type BatchRuleStore, type EditFreeRate,
} from './batch.js';
import type { InboxStore } from './store.js';

// M2-T08: endpointy Batch Approvals. Serwer nie ufa liscie z klienta (approveBatch ocenia reguly ponownie).

/** Port odczytu metryki "odsetek zatwierdzen bez edycji" per proces (widok process_edit_free_rate, migracja 0028). */
export interface EditFreeRateReader {
  rates(): Promise<Record<string, EditFreeRate>>;
}

export class PgEditFreeRateReader implements EditFreeRateReader {
  constructor(private readonly db: Queryable) {}
  async rates(): Promise<Record<string, EditFreeRate>> {
    const r = await this.db.query('SELECT intent_type, decided, edit_free FROM process_edit_free_rate');
    const out: Record<string, EditFreeRate> = {};
    for (const x of r.rows) {
      const decided = Number(x['decided']);
      const edit_free = Number(x['edit_free']);
      out[String(x['intent_type'])] = { decided, edit_free, rate: decided === 0 ? 0 : edit_free / decided };
    }
    return out;
  }
}

export class InMemoryEditFreeRateReader implements EditFreeRateReader {
  constructor(private readonly rows: Parameters<typeof editFreeRateByProcess>[0] = []) {}
  async rates(): Promise<Record<string, EditFreeRate>> {
    return editFreeRateByProcess(this.rows);
  }
}

export interface BatchRouteDeps {
  store: InboxStore;
  rules: BatchRuleStore;
  audit: AuditSink;
  clock: Clock;
  instanceId: string;
  rates: EditFreeRateReader;
  authenticate(req: FastifyRequest): Promise<BatchActor | undefined>;
  rng?: () => number;
}

const TypeSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/);
const ApproveSchema = z
  .object({ intent_type: TypeSchema, approval_ids: z.array(z.string().uuid()).min(1).max(BATCH_LIMIT) })
  .strict();
const RuleSchema = z
  .object({
    intent_type: TypeSchema,
    max_amount_minor: z.number().int().nonnegative(),
    whitelist: z.array(z.string().min(1).max(128)).max(200),
  })
  .strict();

export function registerBatchRoutes(app: FastifyInstance, deps: BatchRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, cid: string, min: 'approver' | 'admin'): Promise<BatchActor | undefined> => {
    const who = await deps.authenticate(req);
    if (!who) {
      sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const allowed = min === 'admin' ? who.role === 'admin' : who.role === 'admin' || who.role === 'approver';
    if (!allowed) {
      sendError(
        reply,
        createError({
          code: 'FORBIDDEN',
          message: min === 'admin' ? 'Reguły paczek zatwierdzeń zarządza tylko admin.' : 'Zatwierdzanie paczki wymaga roli approver lub admin.',
          correlation_id: cid,
        }),
      );
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/inbox/batch', async (req, reply) => {
    const cid = randomUUID();
    if (!(await guard(req, reply, cid, 'approver'))) return reply;
    const t = TypeSchema.safeParse((req.query as { intent_type?: unknown }).intent_type);
    if (!t.success) return sendValidation(reply, cid, 'Brak lub niepoprawny intent_type.', [{ path: ['intent_type'], message: 'wymagany' }]);
    const p = await proposeBatch({ store: deps.store, rules: deps.rules, ...(deps.rng ? { rng: deps.rng } : {}) }, t.data);
    return reply.code(200).send({
      rule: p.rule && { id: p.rule.id, intent_type: p.rule.intentType, max_amount_minor: p.rule.maxAmountMinor, whitelist: p.rule.whitelist },
      batch: p.batch.map((b) => ({ approval_id: b.approvalId, amount_minor: b.amountMinor, vendor: b.vendor })),
      exceptions: p.exceptions.map((e) => ({ approval_id: e.approvalId, reason: e.reason })),
    });
  });

  app.post('/api/v1/inbox/batch/approve', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, 'approver');
    if (!who) return reply;
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || key.length < 8 || key.length > 128) {
      return sendValidation(reply, cid, 'Brak nagłówka Idempotency-Key.', [{ path: ['idempotency-key'], message: 'nagłówek jest wymagany (8-128 znaków)' }]);
    }
    const p = ApproveSchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawne ciało żądania.', p.error.issues);
    const r = await approveBatch(
      { store: deps.store, rules: deps.rules, audit: deps.audit, clock: deps.clock, instanceId: deps.instanceId },
      who,
      p.data.intent_type,
      p.data.approval_ids,
      key,
    );
    return reply.code(200).send({
      approved: r.approved,
      rejected: r.rejected.map((e) => ({ approval_id: e.approvalId, reason: e.reason })),
    });
  });

  app.post('/api/v1/inbox/batch/rules', async (req, reply) => {
    const cid = randomUUID();
    const who = await guard(req, reply, cid, 'admin');
    if (!who) return reply;
    const p = RuleSchema.safeParse(req.body);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawna reguła.', p.error.issues);
    try {
      const rule = await deps.rules.create(who, {
        intentType: p.data.intent_type,
        maxAmountMinor: p.data.max_amount_minor,
        whitelist: p.data.whitelist,
        createdBy: who.id,
      });
      return reply.code(201).send({ id: rule.id });
    } catch {
      return sendError(reply, createError({ code: 'CONFLICT', message: 'Reguła dla tego typu już istnieje.', correlation_id: cid }));
    }
  });

  app.get('/api/v1/inbox/batch/edit-free-rate', async (req, reply) => {
    const cid = randomUUID();
    if (!(await guard(req, reply, cid, 'admin'))) return reply;
    return reply.code(200).send({ processes: await deps.rates.rates() });
  });
}
