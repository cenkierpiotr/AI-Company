import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ProcurementError } from './types.js';
import type { ProcurementService } from './service.js';

export interface ProcurementIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

type Svc = Pick<
  ProcurementService,
  'createRequisition' | 'submitRequisition' | 'decideRequisition' | 'createRfq' | 'sendRfq' | 'recordQuote' | 'proposeOrder' | 'decideOrder' | 'recordScore' | 'ranking' | 'draftContract' | 'proposeContractSignature' | 'signContract'
>;

export interface ProcurementRouteDeps {
  /** undefined = modul wylaczony (PROCUREMENT_ENABLED != 1). */
  service?: Svc;
  authenticate(req: FastifyRequest): Promise<ProcurementIdentity | undefined>;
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
const strList = (b: unknown, k: string): string[] => {
  const v = field(b, k);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};

/** Trasy zakupow: tylko admin/approver; akcje zawsze jako czlowiek, bez cen i danych osobowych w odpowiedziach. */
export function registerProcurementRoutes(app: FastifyInstance, deps: ProcurementRouteDeps): void {
  const post = (path: string, handler: (who: ProcurementIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/procurement/${path}`, async (req, reply) => {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: randomUUID() }));
      if (who.role !== 'admin' && who.role !== 'approver') return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zakupow.', correlation_id: randomUUID() }));
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'PROCUREMENT_DISABLED' });
      try {
        return await handler(who, req.body, deps.service);
      } catch (e) {
        if (e instanceof ProcurementError) {
          const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'INVALID' ? 400 : e.code === 'DISPATCH_FAILED' ? 502 : 409;
          return reply.code(status).send({ ok: false, code: e.code, message: e.message });
        }
        throw e;
      }
    });
  };
  const human = (w: ProcurementIdentity) => ({ kind: 'human' as const, id: w.id });
  const yes = (b: unknown, k: string): boolean => field(b, k) === true;

  post('requisitions', async (w, b, s) => ({ ok: true, ...(await s.createRequisition(human(w), { ref: str(b, 'ref'), itemRef: str(b, 'itemRef'), qty: num(b, 'qty'), requestedBy: w.id })) }));
  post('requisitions/submit', async (w, b, s) => ({ ok: true, requisition: await s.submitRequisition(human(w), str(b, 'id')) }));
  post('requisitions/decide', async (w, b, s) => ({ ok: true, requisition: await s.decideRequisition(human(w), str(b, 'id'), yes(b, 'approve')) }));
  post('rfqs', async (w, b, s) => ({ ok: true, ...(await s.createRfq(human(w), str(b, 'requisitionId'), strList(b, 'suppliers'))) }));
  post('rfqs/send', async (w, b, s) => ({ ok: true, rfq: await s.sendRfq(human(w), str(b, 'rfqId')) }));
  post('quotes', async (w, b, s) => ({ ok: true, ...(await s.recordQuote(human(w), str(b, 'rfqId'), str(b, 'supplierRef'), num(b, 'leadTimeDays'))) }));
  post('orders/propose', async (w, b, s) => ({ ok: true, ...(await s.proposeOrder(human(w), str(b, 'rfqId'), str(b, 'supplierRef'), str(b, 'poRef'))) }));
  post('orders/decide', async (w, b, s) => ({ ok: true, order: await s.decideOrder(human(w), str(b, 'orderId'), yes(b, 'approve')) }));
  post('scores', async (w, b, s) => ({ ok: true, ...(await s.recordScore(human(w), { supplierRef: str(b, 'supplierRef'), period: str(b, 'period'), onTimePct: num(b, 'onTimePct'), qualityPct: num(b, 'qualityPct') })) }));
  post('ranking', async (_w, _b, s) => ({ ok: true, ranking: await s.ranking() }));
  post('contracts', async (w, b, s) => ({ ok: true, ...(await s.draftContract(human(w), { ref: str(b, 'ref'), supplierRef: str(b, 'supplierRef'), validFrom: str(b, 'validFrom'), validTo: str(b, 'validTo') })) }));
  post('contracts/propose-signature', async (w, b, s) => ({ ok: true, ...(await s.proposeContractSignature(human(w), str(b, 'contractId'))) }));
  post('contracts/sign', async (w, b, s) => ({ ok: true, contract: await s.signContract(human(w), str(b, 'contractId')) }));
}
