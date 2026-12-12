import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Identity } from '../auth/tokens.js';
import type { TaskOwnership } from '../mcp/task-ownership.js';
import type { StepSource } from './step-source.js';

export interface EventsStreamDeps {
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
  source: StepSource;
  /** F-07: czy tożsamość może podglądać kroki zadania (własność/rola); fail closed, brak = odmowa. */
  canViewTask(who: Identity, taskId: string): Promise<boolean>;
  /** Maks. równoległych strumieni na tożsamość (domyślnie 5). */
  maxStreamsPerIdentity?: number;
}

const DEFAULT_MAX_STREAMS = 5;

/**
 * Domyślna polityka podglądu: agent tylko własnego zadania; człowiek (każda rola z tokenu/sesji)
 * tylko istniejącego zadania. Nieistniejące zadanie = odmowa (brak wyroczni istnienia).
 */
export function taskViewPolicy(tasks: TaskOwnership): EventsStreamDeps['canViewTask'] {
  return async (who, taskId) => {
    const owner = await tasks.agentOf(taskId);
    if (owner === null) return false;
    return who.kind === 'service' ? who.agentId === owner : true;
  };
}

function identityKey(who: Identity): string {
  return who.kind === 'human' ? `human:${who.personId}` : `service:${who.agentId}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Heartbeat: przeciwko proxy/przeglądarkom zrywającym bezczynne strumienie.
const KEEPALIVE_MS = 15_000;

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

/**
 * GET /api/v1/events/stream?task_id=<uuid> (SSE): kroki evt.task.step dla jednego zadania.
 * Ramka: event: task.step + data: {task_id, payload, ts, actor}. Zdarzenie pushowane w chwili przyjścia,
 * więc krok jest widoczny w UI w < 2 s od publikacji.
 */
export function registerEventsStreamRoute(app: FastifyInstance, deps: EventsStreamDeps): void {
  const maxStreams = deps.maxStreamsPerIdentity ?? DEFAULT_MAX_STREAMS;
  // Liczniki otwartych strumieni per tożsamość (pamięć procesu; strumień żyje w jednym procesie).
  const open = new Map<string, number>();
  app.get('/api/v1/events/stream', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    const taskId = (req.query as Record<string, unknown>)['task_id'];
    if (typeof taskId !== 'string' || !UUID.test(taskId)) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Parametr task_id musi być UUID zadania.',
          correlation_id: cid,
          field_errors: [{ field: 'task_id', message: 'Niepoprawny UUID.' }],
        }),
      );
    }

    if (!(await deps.canViewTask(who, taskId))) {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Brak uprawnień do kroków tego zadania.', correlation_id: cid }));
    }
    const key = identityKey(who);
    const current = open.get(key) ?? 0;
    if (current >= maxStreams) {
      return send(
        reply,
        createError({ code: 'RATE_LIMITED', message: 'Zbyt wiele otwartych strumieni dla tej tożsamości.', correlation_id: cid, retry_after_ms: 5_000 }),
      );
    }
    open.set(key, current + 1);

    // Ręczny zapis do gniazda: Fastify hijack, SSE to długotrwały strumień.
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no', // nginx: bez buforowania
      connection: 'keep-alive',
    });
    reply.raw.write(': subskrypcja otwarta\n\n');

    const res: { unsubscribe?: () => void; keepalive?: ReturnType<typeof setInterval> } = {};
    let closed = false;
    const cleanup = (): void => {
      if (closed) return;
      closed = true;
      const left = (open.get(key) ?? 1) - 1;
      if (left <= 0) open.delete(key);
      else open.set(key, left);
      res.unsubscribe?.();
      if (res.keepalive) clearInterval(res.keepalive);
      if (!reply.raw.writableEnded) reply.raw.end();
    };

    // R-21: close podpiety przed subscribe/write, by wyjatek nie zostawil wycieklego licznika strumieni.
    req.raw.on('close', cleanup);
    res.unsubscribe = deps.source.subscribe(taskId, (step) => {
      if (closed || reply.raw.writableEnded) return;
      const data = JSON.stringify({
        task_id: step.payload.task_id,
        payload: step.payload,
        ts: step.ts,
        actor: { kind: step.actorKind, id: step.actorId },
      });
      reply.raw.write(`event: task.step\ndata: ${data}\n\n`);
    });
    res.keepalive = setInterval(() => {
      if (closed || reply.raw.writableEnded) return;
      reply.raw.write(': keepalive\n\n');
    }, KEEPALIVE_MS);

    // Zwrot po hijack: odpowiedź już piszemy ręcznie, Fastify nie może jej dokończyć.
    return reply;
  });
}
