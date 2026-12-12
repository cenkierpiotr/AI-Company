import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MaintenanceService } from './service.js';
import { MaintenanceError, type AssetKind, type WorkOrderKind, type WorkOrderPriority } from './types.js';

export interface MaintenanceIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

type Svc = Pick<MaintenanceService, 'registerAsset' | 'createInspectionPlan' | 'dueInspections' | 'recordInspection' | 'createWorkOrder' | 'planWorkOrder' | 'proposeDowntime' | 'approveDowntime' | 'completeWorkOrder'>;

export interface MaintenanceRouteDeps {
  /** undefined = modul wylaczony (MAINTENANCE_ENABLED != 1). */
  service?: Svc;
  authenticate(req: FastifyRequest): Promise<MaintenanceIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const field = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];
const str = (b: unknown, k: string): string => {
  const v = field(b, k);
  return typeof v === 'string' && v.length < 400 ? v : '';
};
const num = (b: unknown, k: string): number => {
  const v = field(b, k);
  return typeof v === 'number' ? v : Number.NaN;
};

/** Trasy utrzymania ruchu: tylko admin/approver; akcje zawsze jako czlowiek (przestoj i zamkniecie nigdy jako agent). */
export function registerMaintenanceRoutes(app: FastifyInstance, deps: MaintenanceRouteDeps): void {
  const post = (path: string, handler: (who: MaintenanceIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/maintenance/${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      if (who.role !== 'admin' && who.role !== 'approver') return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do utrzymania ruchu.', correlation_id: randomUUID() }));
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'MAINTENANCE_DISABLED' });
      try {
        return await handler(who, req.body, deps.service);
      } catch (e) {
        if (e instanceof MaintenanceError) {
          const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'INVALID' ? 400 : e.code === 'DISPATCH_FAILED' ? 502 : 409;
          return reply.code(status).send({ ok: false, code: e.code, message: e.message });
        }
        throw e;
      }
    });
  };
  const human = (w: MaintenanceIdentity) => ({ kind: 'human' as const, id: w.id });

  post('assets', async (w, b, s) => ({ ok: true, ...(await s.registerAsset(human(w), { ref: str(b, 'ref'), kind: str(b, 'kind') as AssetKind })) }));
  post('plans', async (w, b, s) => ({ ok: true, ...(await s.createInspectionPlan(human(w), { ref: str(b, 'ref'), assetId: str(b, 'assetId'), cadenceDays: num(b, 'cadenceDays'), firstDue: str(b, 'firstDue') })) }));
  post('plans/due', async (_w, b, s) => ({ ok: true, plans: await s.dueInspections(num(b, 'withinDays')) }));
  post('plans/record', async (w, b, s) => ({ ok: true, plan: await s.recordInspection(human(w), str(b, 'planId'), str(b, 'doneOn')) }));
  post('orders', async (w, b, s) => ({ ok: true, ...(await s.createWorkOrder(human(w), { ref: str(b, 'ref'), assetId: str(b, 'assetId'), kind: str(b, 'kind') as WorkOrderKind, priority: str(b, 'priority') as WorkOrderPriority })) }));
  post('orders/plan', async (w, b, s) => ({ ok: true, order: await s.planWorkOrder(human(w), str(b, 'orderId'), str(b, 'date')) }));
  post('orders/propose-downtime', async (w, b, s) => ({ ok: true, ...(await s.proposeDowntime(human(w), str(b, 'orderId'))) }));
  post('orders/approve-downtime', async (w, b, s) => ({ ok: true, order: await s.approveDowntime(human(w), str(b, 'orderId')) }));
  post('orders/complete', async (w, b, s) => ({ ok: true, order: await s.completeWorkOrder(human(w), str(b, 'orderId')) }));
}
