import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ServiceBillingError, type ServiceBillingService } from './service.js';

export interface ServiceBillingIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ServiceBillingRouteDeps {
  /** undefined = modul wylaczony (SERVICE_BILLING_ENABLED != 1). */
  service?: Pick<ServiceBillingService, 'addRateCard' | 'logTime' | 'approveEntry' | 'previewSettlement' | 'createInvoiceDraft' | 'approveDraft' | 'handOffDraft'>;
  authenticate(req: FastifyRequest): Promise<ServiceBillingIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const field = (b: unknown, k: string): unknown => (b as Record<string, unknown> | null | undefined)?.[k];
const str = (b: unknown, k: string): string => {
  const v = field(b, k);
  return typeof v === 'string' && v.length < 4100 ? v : '';
};
const num = (b: unknown, k: string): number => Number(field(b, k));

/** Trasy rozliczen uslug: wylacznie role admin/approver; wszystkie akcje wykonuje czlowiek (agent proponuje przez inbox). */
export function registerServiceBillingRoutes(app: FastifyInstance, deps: ServiceBillingRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<ServiceBillingIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do rozliczen uslug.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const post = (path: string, handler: (a: { kind: 'human'; id: string }, b: unknown, s: NonNullable<ServiceBillingRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/service-billing/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'SERVICE_BILLING_DISABLED' });
      try {
        return await handler({ kind: 'human', id: who.id }, req.body, deps.service);
      } catch (e) {
        if (e instanceof ServiceBillingError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };

  post('rates', async (a, b, s) => ({ ok: true, ...(await s.addRateCard({ clientRef: str(b, 'clientRef'), role: str(b, 'role'), hourlyRateMinor: num(b, 'hourlyRateMinor'), validFrom: str(b, 'validFrom'), validTo: str(b, 'validTo') || null }, a)) }));
  post('time', async (a, b, s) => ({
    ok: true,
    ...(await s.logTime({ entryKey: str(b, 'entryKey'), projectId: str(b, 'projectId'), clientRef: str(b, 'clientRef'), workedOn: str(b, 'workedOn'), minutes: num(b, 'minutes'), role: str(b, 'role'), description: str(b, 'description'), billable: field(b, 'billable') !== false }, a)),
  }));
  post('time/approve', async (a, b, s) => ({ ok: true, entry: await s.approveEntry(str(b, 'entryId'), a) }));
  post('settlement/preview', async (_a, b, s) => ({ ok: true, settlement: await s.previewSettlement(str(b, 'clientRef'), str(b, 'periodFrom'), str(b, 'periodTo')) }));
  post('drafts', async (a, b, s) => {
    const raw = field(b, 'fixed');
    const fixed = Array.isArray(raw) ? raw.map((f: unknown) => ({ description: str(f, 'description'), amountMinor: num(f, 'amountMinor') })) : [];
    return { ok: true, ...(await s.createInvoiceDraft({ clientRef: str(b, 'clientRef'), periodFrom: str(b, 'periodFrom'), periodTo: str(b, 'periodTo'), fixed }, a)) };
  });
  post('drafts/approve', async (a, b, s) => ({ ok: true, draft: await s.approveDraft(str(b, 'draftId'), a) }));
  post('drafts/hand-off', async (a, b, s) => ({ ok: true, draft: await s.handOffDraft(str(b, 'draftId'), a) }));
}
