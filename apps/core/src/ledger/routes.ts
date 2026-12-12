import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { LedgerError, type LedgerService } from './service.js';
import { ACCOUNT_KINDS, type AccountKind } from './types.js';

export interface LedgerIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface LedgerRouteDeps {
  /** undefined = modul wylaczony (LEDGER_ENABLED != 1). */
  service?: Pick<LedgerService, 'addAccount' | 'openPeriod' | 'createEntry' | 'postEntry' | 'reverseEntry' | 'importStatement' | 'matchBankLine' | 'requestClose' | 'decideClose' | 'trialBalance'>;
  authenticate(req: FastifyRequest): Promise<LedgerIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};

const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 400 ? v : undefined;
};

/** Trasy ksiegi: wylacznie rola admin/approver (czlowiek); agenci dzialaja przez serwis, nie przez HTTP. */
export function registerLedgerRoutes(app: FastifyInstance, deps: LedgerRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<LedgerIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do ksiegi.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof LedgerError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };

  const post = (path: string, handler: (who: LedgerIdentity, body: unknown, svc: NonNullable<LedgerRouteDeps['service']>) => Promise<unknown>): void => {
    app.post(`/api/v1/ledger/${path}`, async (req, reply) => {
      const who = await guard(req, reply);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'LEDGER_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };

  const human = (w: LedgerIdentity) => ({ kind: 'human' as const, id: w.id });

  post('accounts', async (w, b, s) => {
    const kind = str(b, 'kind') as AccountKind | undefined;
    if (!kind || !ACCOUNT_KINDS.includes(kind)) throw new LedgerError('INVALID', 'Zly rodzaj konta.');
    return { ok: true, ...(await s.addAccount({ code: str(b, 'code') ?? '', name: str(b, 'name') ?? '', kind }, human(w))) };
  });
  post('periods', async (w, b, s) => ({ ok: true, ...(await s.openPeriod(str(b, 'period') ?? '', human(w))) }));
  post('entries', async (w, b, s) => {
    const raw = (b as { lines?: unknown } | null)?.lines;
    const lines = Array.isArray(raw)
      ? raw.map((l) => ({ accountCode: String((l as Record<string, unknown>)['accountCode'] ?? ''), side: (l as Record<string, unknown>)['side'] as 'debit' | 'credit', amountMinor: Number((l as Record<string, unknown>)['amountMinor']) }))
      : [];
    return { ok: true, ...(await s.createEntry({ bookedOn: str(b, 'bookedOn') ?? '', description: str(b, 'description') ?? '', sourceRef: str(b, 'sourceRef') ?? '', lines }, human(w))) };
  });
  post('entries/post', async (w, b, s) => ({ ok: true, ...(await s.postEntry(str(b, 'entryId') ?? '', human(w))) }));
  post('entries/reverse', async (w, b, s) => ({ ok: true, ...(await s.reverseEntry(str(b, 'entryId') ?? '', str(b, 'bookedOn') ?? '', human(w))) }));
  post('bank/import', async (w, b, s) => ({ ok: true, ...(await s.importStatement(str(b, 'statementRef') ?? '', human(w))) }));
  post('bank/match', async (w, b, s) => ({ ok: true, ...(await s.matchBankLine(str(b, 'lineId') ?? '', human(w))) }));
  post('close/request', async (w, b, s) => ({ ok: true, ...(await s.requestClose(str(b, 'period') ?? '', human(w))) }));
  post('close/decide', async (w, b, s) => ({ ok: true, ...(await s.decideClose(str(b, 'period') ?? '', (b as { approve?: unknown } | null)?.approve === true, human(w))) }));
  post('trial', async (_w, b, s) => ({ ok: true, ...(await s.trialBalance(str(b, 'period') ?? '')) }));
}
