import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { SalesInvoicingError, type SalesInvoicingService } from './service.js';
import type { InvoiceLine } from './types.js';

export interface SalesInvoicingIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface SalesInvoicingRouteDeps {
  /** undefined = modul wylaczony (SALES_INVOICING_ENABLED != 1). */
  service?: Pick<SalesInvoicingService, 'draftInvoice' | 'draftCorrection' | 'approve' | 'cancelDraft' | 'dispatchToKsef' | 'get'>;
  authenticate(req: FastifyRequest): Promise<SalesInvoicingIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};

const parseLines = (b: unknown): InvoiceLine[] => {
  const raw = (b as { lines?: unknown } | null | undefined)?.lines;
  if (!Array.isArray(raw)) throw new SalesInvoicingError('INVALID', 'Brak pozycji.');
  return raw.map((x) => {
    const o = (x ?? {}) as Record<string, unknown>;
    return {
      description: typeof o['description'] === 'string' ? o['description'] : '',
      quantity: typeof o['quantity'] === 'number' ? o['quantity'] : Number.NaN,
      unitNetMinor: typeof o['unitNetMinor'] === 'number' ? o['unitNetMinor'] : Number.NaN,
      vatPercent: typeof o['vatPercent'] === 'number' ? o['vatPercent'] : Number.NaN,
    };
  });
};

/** Trasy sprzedazy fakturowanej: tylko role admin/approver; kazda decyzja wystepuje jako czlowiek (kind=human). */
export function registerSalesInvoicingRoutes(app: FastifyInstance, deps: SalesInvoicingRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<SalesInvoicingIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do faktur sprzedazowych.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof SalesInvoicingError) {
        const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : e.code === 'UPSTREAM' ? 502 : 400;
        return reply.code(status).send({ ok: false, code: e.code, message: e.message });
      }
      throw e;
    }
  };

  const post = (path: string, handler: (who: SalesInvoicingIdentity, body: unknown, svc: NonNullable<SalesInvoicingRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/sales-invoicing/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'SALES_INVOICING_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };

  const human = (w: SalesInvoicingIdentity) => ({ kind: 'human' as const, id: w.id });

  post('invoices', async (w, b, s) => {
    const dealRef = str(b, 'dealRef');
    const orderRef = str(b, 'orderRef');
    return {
      ok: true,
      ...(await s.draftInvoice(
        {
          buyerRef: str(b, 'buyerRef') ?? '',
          ...(dealRef === undefined ? {} : { dealRef }),
          ...(orderRef === undefined ? {} : { orderRef }),
          lines: parseLines(b),
          issueDate: str(b, 'issueDate') ?? '',
          dueDate: str(b, 'dueDate') ?? '',
          idempotencyKey: str(b, 'idempotencyKey') ?? '',
        },
        human(w),
      )),
    };
  });
  post('corrections', async (w, b, s) => ({
    ok: true,
    ...(await s.draftCorrection({ correctsId: str(b, 'correctsId') ?? '', lines: parseLines(b), issueDate: str(b, 'issueDate') ?? '', dueDate: str(b, 'dueDate') ?? '', idempotencyKey: str(b, 'idempotencyKey') ?? '' }, human(w))),
  }));
  post('invoices/approve', async (w, b, s) => ({ ok: true, ...(await s.approve(str(b, 'invoiceId') ?? '', human(w))) }));
  post('invoices/cancel', async (w, b, s) => ({ ok: true, invoice: await s.cancelDraft(str(b, 'invoiceId') ?? '', human(w)) }));
  post('invoices/dispatch', async (w, b, s) => ({ ok: true, ...(await s.dispatchToKsef(str(b, 'invoiceId') ?? '', human(w))) }));

  app.get('/api/v1/sales-invoicing/invoices/:id', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    if (!deps.service) return reply.code(409).send({ ok: false, code: 'SALES_INVOICING_DISABLED' });
    const svc = deps.service;
    return run(reply, async () => {
      const inv = await svc.get((req.params as { id: string }).id);
      if (!inv) throw new SalesInvoicingError('NOT_FOUND', 'Nie znaleziono faktury.');
      return { ok: true, invoice: inv };
    });
  });
}
