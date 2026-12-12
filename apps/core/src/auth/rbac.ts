import { createError, roleAtLeast, toHttp, type Role } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Identity } from './tokens.js';

export type Human = Extract<Identity, { kind: 'human' }>;

// Strażnik roli: zwraca tożsamość człowieka albo wysyła 401/403 i zwraca undefined.
// Użycie: const who = await guard(req, reply); if (!who) return reply;
export function requireRole(
  authenticate: (req: FastifyRequest) => Promise<Identity | undefined>,
  min: Role,
): (req: FastifyRequest, reply: FastifyReply) => Promise<Human | undefined> {
  return async (req, reply) => {
    const cid = randomUUID();
    const who = await authenticate(req);
    const deny = (code: 'UNAUTHENTICATED' | 'FORBIDDEN', message: string) => {
      const h = toHttp(createError({ code, message, correlation_id: cid }));
      void reply.code(h.status).headers(h.headers).send(h.body);
      return undefined;
    };
    if (!who) return deny('UNAUTHENTICATED', 'Brak uwierzytelnienia.');
    if (who.kind !== 'human' || !roleAtLeast(who.role, min)) return deny('FORBIDDEN', `Wymagana rola co najmniej ${min}.`);
    return who;
  };
}
