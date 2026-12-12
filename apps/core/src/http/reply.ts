import { createError, toHttp, type ActionableError } from '@acos/contracts';
import type { FastifyReply } from 'fastify';

// Wspolne helpery odpowiedzi HTTP dla tras M2 (ten sam ksztalt bledow co reszta API).
export function sendError(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function sendValidation(
  reply: FastifyReply,
  cid: string,
  message: string,
  issues: { path: PropertyKey[]; message: string }[],
): FastifyReply {
  return sendError(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message,
      correlation_id: cid,
      field_errors: issues.map((i) => ({ field: i.path.map(String).join('.') || 'body', message: i.message })),
    }),
  );
}
