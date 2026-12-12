import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LogisticsService } from './service.js';
import { LogisticsError, type Actor } from './types.js';

export interface LogisticsIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface LogisticsRouteDeps {
  /** undefined = modul wylaczony (LOGISTICS_ENABLED != 1). */
  service?: Pick<LogisticsService, 'stockLevel' | 'receiveStock' | 'reserve' | 'createShipment' | 'getShipment' | 'approveShipment' | 'refreshStatus' | 'recordDamageProtocol' | 'scheduleReturnPickup' | 'decideReturnPickup'>;
  authenticate(req: FastifyRequest): Promise<LogisticsIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const HTTP: Record<string, number> = { NOT_FOUND: 404, FORBIDDEN: 403, INVALID: 400, INSUFFICIENT_STOCK: 409, NO_RESERVATION: 409, CONFLICT: 409, NOT_APPROVED: 409, ALREADY_DECIDED: 409, CARRIER_FAILED: 502 };

export function registerLogisticsRoutes(app: FastifyInstance, deps: LogisticsRouteDeps): void {
  /** read = admin/approver/viewer, write = admin/approver. compliance nie ma dostepu. */
  const guard = async (req: FastifyRequest, reply: FastifyReply, mode: 'read' | 'write'): Promise<LogisticsIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    const allowed = mode === 'read' ? who.role !== 'compliance' : who.role === 'admin' || who.role === 'approver';
    if (!allowed) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const human = (who: LogisticsIdentity): Actor => ({ kind: 'human', id: who.id });
  const fail = (reply: FastifyReply, e: unknown): FastifyReply => {
    if (e instanceof LogisticsError) return reply.code(HTTP[e.code] ?? 400).send({ ok: false, code: e.code });
    throw e;
  };
  const param = (req: FastifyRequest, name: string): string => String((req.params as Record<string, string | undefined>)[name] ?? '');
  const body = (req: FastifyRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const num = (v: unknown): number => (typeof v === 'number' ? v : Number.NaN);

  app.get('/api/v1/logistics/stock/:sku', async (req, reply) => {
    if (!(await guard(req, reply, 'read'))) return reply;
    if (!deps.service) return { enabled: false };
    try {
      return { enabled: true, stock: await deps.service.stockLevel(param(req, 'sku')) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/stock/:sku/receive', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    try {
      return { ok: true, stock: await deps.service.receiveStock(human(who), param(req, 'sku'), num(body(req)['qty'])) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/reservations', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    const b = body(req);
    try {
      const r = await deps.service.reserve(human(who), text(b['sku']), num(b['qty']), text(b['orderRef']));
      return reply.code(r.created ? 201 : 200).send({ ok: true, ...r });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/shipments', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    const b = body(req);
    const raw = Array.isArray(b['items']) ? (b['items'] as unknown[]) : [];
    const items = raw.map((i) => {
      const o = i && typeof i === 'object' ? (i as Record<string, unknown>) : {};
      return { sku: text(o['sku']), qty: num(o['qty']) };
    });
    try {
      const r = await deps.service.createShipment(human(who), text(b['orderRef']), items);
      return reply.code(r.created ? 202 : 200).send({ ok: true, ...r });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.get('/api/v1/logistics/shipments/:id', async (req, reply) => {
    if (!(await guard(req, reply, 'read'))) return reply;
    if (!deps.service) return { enabled: false };
    try {
      return { enabled: true, shipment: await deps.service.getShipment(param(req, 'id')) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/shipments/:id/approve', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    try {
      return { ok: true, shipment: await deps.service.approveShipment(human(who), param(req, 'id')) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/shipments/:id/refresh', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    try {
      return { ok: true, shipment: await deps.service.refreshStatus(human(who), param(req, 'id')) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/shipments/:id/damage', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    const refs = Array.isArray(body(req)['evidenceRefs']) ? (body(req)['evidenceRefs'] as unknown[]).map(text) : [];
    try {
      const r = await deps.service.recordDamageProtocol(human(who), param(req, 'id'), refs);
      return reply.code(r.created ? 201 : 200).send({ ok: true, ...r });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/shipments/:id/return', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    try {
      const r = await deps.service.scheduleReturnPickup(human(who), param(req, 'id'));
      return reply.code(r.created ? 202 : 200).send({ ok: true, ...r });
    } catch (e) {
      return fail(reply, e);
    }
  });

  app.post('/api/v1/logistics/returns/:id/decide', async (req, reply) => {
    const who = await guard(req, reply, 'write');
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'LOGISTICS_DISABLED' });
    const d = text(body(req)['decision']);
    if (d !== 'approved' && d !== 'rejected') return reply.code(400).send({ ok: false, code: 'INVALID' });
    try {
      return { ok: true, pickup: await deps.service.decideReturnPickup(human(who), param(req, 'id'), d) };
    } catch (e) {
      return fail(reply, e);
    }
  });
}
