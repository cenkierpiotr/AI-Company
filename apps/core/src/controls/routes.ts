import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ControlsError, type ControlsService } from './service.js';
import type { ControlFrequency, ControlKind, TestResult } from './types.js';

export interface ControlsIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ControlsRouteDeps {
  /** undefined = modul wylaczony (CONTROLS_ENABLED != 1). */
  service?: Pick<ControlsService, 'registerControl' | 'activate' | 'retire' | 'recordTest' | 'linkRisk' | 'overdueTests' | 'matrix' | 'uncoveredRisks' | 'listControls' | 'testHistory'>;
  authenticate(req: FastifyRequest): Promise<ControlsIdentity | undefined>;
}

const send = (reply: FastifyReply, e: ActionableError): FastifyReply => {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
};
const str = (b: unknown, k: string): string | undefined => {
  const v = (b as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === 'string' && v.length > 0 && v.length < 600 ? v : undefined;
};

/** Trasy kontroli: zapis admin/approver, odczyt rowniez compliance/viewer. Aktywacja i wycofanie tylko czlowiek (tozsamosc z authenticate jest czlowiekiem). */
export function registerControlsRoutes(app: FastifyInstance, deps: ControlsRouteDeps): void {
  const guard = async (req: FastifyRequest, reply: FastifyReply, write: boolean): Promise<ControlsIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (write && who.role !== 'admin' && who.role !== 'approver') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnien do zapisu kontroli.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };
  const run = async (reply: FastifyReply, fn: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ControlsError) return reply.code(e.code === 'NOT_FOUND' ? 404 : e.code === 'FORBIDDEN' ? 403 : e.code === 'CONFLICT' ? 409 : 400).send({ ok: false, code: e.code, message: e.message });
      throw e;
    }
  };
  type Svc = NonNullable<ControlsRouteDeps['service']>;
  const post = (path: string, handler: (who: ControlsIdentity, body: unknown, svc: Svc) => Promise<unknown>): void => {
    app.post(`/api/v1/controls/${path}`, async (req, reply) => {
      const who = await guard(req, reply, true);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'CONTROLS_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(who, req.body, svc));
    });
  };
  const get = (path: string, handler: (svc: Svc, req: FastifyRequest) => Promise<unknown>): void => {
    app.get(`/api/v1/controls/${path}`, async (req, reply) => {
      const who = await guard(req, reply, false);
      if (!who) return reply;
      if (!deps.service) return reply.code(409).send({ ok: false, code: 'CONTROLS_DISABLED' });
      const svc = deps.service;
      return run(reply, () => handler(svc, req));
    });
  };
  const human = (w: ControlsIdentity) => ({ kind: 'human' as const, id: w.id });

  post('register', async (w, b, s) =>
    ({ ok: true, ...(await s.registerControl({ title: str(b, 'title') ?? '', objective: str(b, 'objective') ?? '', ownerId: str(b, 'ownerId') ?? '', kind: (str(b, 'kind') ?? '') as ControlKind, frequency: (str(b, 'frequency') ?? '') as ControlFrequency }, human(w))) }),
  );
  post('activate', async (w, b, s) => ({ ok: true, control: await s.activate(str(b, 'controlId') ?? '', human(w)) }));
  post('retire', async (w, b, s) => ({ ok: true, control: await s.retire(str(b, 'controlId') ?? '', human(w)) }));
  post('tests', async (w, b, s) => ({ ok: true, test: await s.recordTest(str(b, 'controlId') ?? '', (str(b, 'result') ?? '') as TestResult, str(b, 'evidenceRef') ?? null, human(w)) }));
  post('links', async (w, b, s) => ({ ok: true, ...(await s.linkRisk(str(b, 'controlId') ?? '', str(b, 'riskId') ?? '', human(w))) }));
  get('list', async (s) => ({ ok: true, controls: await s.listControls() }));
  get('matrix', async (s) => ({ ok: true, rows: await s.matrix() }));
  get('uncovered', async (s) => ({ ok: true, risks: await s.uncoveredRisks() }));
  get('overdue', async (s) => ({ ok: true, controls: await s.overdueTests() }));
  get('history', async (s, req) => {
    const id = (req.query as Record<string, string | undefined>)['controlId'];
    if (!id) throw new ControlsError('INVALID', 'Wymagane controlId.');
    return { ok: true, tests: await s.testHistory(id) };
  });
}
