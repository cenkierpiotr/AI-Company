import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { importBaselineCsv, summarizeBaseline, type BaselineStore } from './baseline.js';
import { aggregateReport, type ProcessMetricsStore } from './process-metrics.js';

// M3-T12: raport ekonomii (koszt na fakture, czas na decyzje) i import pomiaru bazowego. Rola admin lub compliance.

export interface MetricsRouteDeps {
  baseline: BaselineStore;
  metrics: ProcessMetricsStore;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const ImportSchema = z.object({ csv: z.string().min(1).max(1_000_000) }).strict();

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerMetricsRoutes(app: FastifyInstance, deps: MetricsRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return false;
    }
    if (who.role !== 'admin' && who.role !== 'compliance') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Metryki ekonomii wymagaja roli admin lub compliance.', correlation_id: cid }));
      return false;
    }
    return true;
  };

  app.get('/api/v1/metrics/economics', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const baseline = summarizeBaseline(await deps.baseline.list());
    const report = aggregateReport(await deps.metrics.list(), { baselineMedianSeconds: baseline.medianSeconds });
    return reply.code(200).send({ report, baseline });
  });

  app.post('/api/v1/metrics/baseline', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const parsed = ImportSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne dane importu pomiaru bazowego.',
          correlation_id: randomUUID(),
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    try {
      const result = await importBaselineCsv(parsed.data.csv, deps.baseline);
      return reply.code(200).send(result);
    } catch (e) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: e instanceof Error ? e.message : 'Niepoprawny CSV.',
          correlation_id: randomUUID(),
          field_errors: [{ field: 'csv', message: 'Niepoprawny naglowek CSV.' }],
        }),
      );
    }
  });
}
