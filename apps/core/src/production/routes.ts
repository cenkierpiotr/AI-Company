import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ProductionService } from './service.js';
import { ProductionError } from './types.js';

export interface ProductionIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

type Svc = Pick<ProductionService, 'createBom' | 'createOrder' | 'planOrder' | 'schedule' | 'proposeRelease' | 'releaseOrder' | 'reportOutput' | 'proposeClose' | 'settlementPreview' | 'closeOrder'>;

export interface ProductionRouteDeps {
  /** undefined = modul wylaczony (PRODUCTION_ENABLED != 1). */
  service?: Svc;
  authenticate(req: FastifyRequest): Promise<ProductionIdentity | undefined>;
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
const lines = (b: unknown): { componentRef: string; qty: number }[] => {
  const v = field(b, 'lines');
  return Array.isArray(v) ? v.map((l) => ({ componentRef: str(l, 'componentRef'), qty: num(l, 'qty') })) : [];
};

/** Trasy produkcji: tylko admin/approver; akcje zawsze jako czlowiek (uruchomienie i zamkniecie nigdy jako agent). */
export function registerProductionRoutes(app: FastifyInstance, deps: ProductionRouteDeps): void {
  const post = (path: string, handler: (who: ProductionIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/production/${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      if (who.role !== 'admin' && who.role !== 'approver') return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do produkcji.', correlation_id: randomUUID() }));
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PRODUCTION_DISABLED' });
      try {
        return await handler(who, req.body, deps.service);
      } catch (e) {
        if (e instanceof ProductionError) {
          const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'INVALID' ? 400 : e.code === 'DISPATCH_FAILED' ? 502 : 409;
          return reply.code(status).send({ ok: false, code: e.code, message: e.message });
        }
        throw e;
      }
    });
  };
  const human = (w: ProductionIdentity) => ({ kind: 'human' as const, id: w.id });

  post('boms', async (w, b, s) => ({ ok: true, ...(await s.createBom(human(w), { ref: str(b, 'ref'), productRef: str(b, 'productRef'), lines: lines(b) })) }));
  post('orders', async (w, b, s) => ({ ok: true, ...(await s.createOrder(human(w), { ref: str(b, 'ref'), bomId: str(b, 'bomId'), qty: num(b, 'qty') })) }));
  post('orders/plan', async (w, b, s) => ({ ok: true, order: await s.planOrder(human(w), str(b, 'orderId'), str(b, 'start'), str(b, 'end')) }));
  post('schedule', async (_w, b, s) => ({ ok: true, orders: await s.schedule(str(b, 'from'), str(b, 'to')) }));
  post('orders/propose-release', async (w, b, s) => ({ ok: true, ...(await s.proposeRelease(human(w), str(b, 'orderId'))) }));
  post('orders/release', async (w, b, s) => ({ ok: true, order: await s.releaseOrder(human(w), str(b, 'orderId')) }));
  post('orders/output', async (w, b, s) => ({ ok: true, order: await s.reportOutput(human(w), str(b, 'orderId'), num(b, 'producedQty'), num(b, 'scrapQty')) }));
  post('orders/propose-close', async (w, b, s) => ({ ok: true, ...(await s.proposeClose(human(w), str(b, 'orderId'))) }));
  post('orders/settlement-preview', async (_w, b, s) => ({ ok: true, ...(await s.settlementPreview(str(b, 'orderId'))) }));
  post('orders/close', async (w, b, s) => ({ ok: true, ...(await s.closeOrder(human(w), str(b, 'orderId'))) }));
}
