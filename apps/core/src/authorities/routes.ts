import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AuthorityError, ledgerToJpkPayload, type AuthorityService } from './service.js';
import { FILING_KINDS, type FilingKind, type LedgerRow } from './types.js';

export interface AuthorityIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface AuthorityRouteDeps {
  /** undefined = modul wylaczony (AUTHORITIES_ENABLED != 1). */
  service?: Pick<AuthorityService, 'prepare' | 'requestApproval' | 'decide' | 'addDeadline' | 'dueSoon'>;
  authenticate(req: FastifyRequest): Promise<AuthorityIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};

/** Trasy urzedow: tylko admin/approver; zlozenie (decide) nigdy bez zalogowanego czlowieka. */
export function registerAuthorityRoutes(app: FastifyInstance, deps: AuthorityRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<AuthorityIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zgloszen urzedowych.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const post = (path: string, handler: (who: AuthorityIdentity, body: unknown, svc: NonNullable<AuthorityRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/authorities/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'AUTHORITIES_DISABLED' });
      try {
        return await handler(who, req.body, deps.service);
      } catch (e) {
        if (e instanceof AuthorityError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
        throw e;
      }
    });
  };

  const human = (w: AuthorityIdentity) => ({ kind: 'human' as const, id: w.id });
  const kindOf = (b: unknown): FilingKind => {
    const k = str(b, 'kind') as FilingKind | undefined;
    if (!k || !FILING_KINDS.includes(k)) throw new AuthorityError('INVALID', 'Nieznany rodzaj zgloszenia.');
    return k;
  };

  post('filings', async (w, b, s) => {
    const rows = (b as { ledger?: unknown } | null)?.ledger;
    const payload = Array.isArray(rows) ? ledgerToJpkPayload(rows as LedgerRow[]) : (b as { payload?: unknown } | null)?.payload;
    return { ok: true, ...(await s.prepare(kindOf(b), str(b, 'period') ?? '', payload, human(w))) };
  });
  post('filings/request-approval', async (w, b, s) => ({ ok: true, ...(await s.requestApproval(str(b, 'filingId') ?? '', human(w))) }));
  post('filings/decide', async (w, b, s) => ({ ok: true, filing: await s.decide(str(b, 'filingId') ?? '', (b as { approve?: unknown } | null)?.approve === true, human(w)) }));
  post('deadlines', async (w, b, s) => ({ ok: true, ...(await s.addDeadline(kindOf(b), str(b, 'period') ?? '', str(b, 'dueDate') ?? '', human(w))) }));
  post('deadlines/due', async (_w, b, s) => ({ ok: true, deadlines: await s.dueSoon(Math.min(Math.max(Number((b as { withinDays?: unknown } | null)?.withinDays ?? 7), 0), 366)) }));
}
