import { createError, toHttp, type ActionableError, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AiLabelSettings, AiLabelSettingsWriter } from './labeling.js';
import type { AdminIdentity } from '../safety/routes.js';

// Trasa admina dla ustawienia ai_sender_label (art. 50 AI Act). Wyłączenie etykiety
// nadawcy wymaga potwierdzenia ostrzeżenia prawnego (confirm_acknowledged) i wpisu
// w audycie. Stopka i metadane X-AI-Generated nie są konfigurowalne.
export interface AiLabelRouteDeps {
  reader: AiLabelSettings;
  writer: AiLabelSettingsWriter;
  audit: AuditSink;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const BodySchema = z
  .object({
    enabled: z.boolean(),
    confirm_acknowledged: z.boolean(),
    reason: z.string().min(1),
  })
  .strict();

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

export function registerAiLabelRoute(app: FastifyInstance, deps: AiLabelRouteDeps): void {
  app.get('/admin/ai-label', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.role !== 'admin') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    }
    const enabled = await deps.reader.senderLabelEnabled();
    return reply.code(200).send({ enabled });
  });

  app.post('/admin/ai-label', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.role !== 'admin') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    }
    const parsed = BodySchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne ciało żądania.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
        }),
      );
    }
    const b = parsed.data;
    const from = await deps.reader.senderLabelEnabled();

    // Audyt odmowy: wyłączenie bez potwierdzenia ostrzeżenia jest odrzucane, ale ślad zostaje.
    if (!b.enabled && !b.confirm_acknowledged) {
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'settings.ai_sender_label.set',
        meta: { from_state: String(from), to_state: String(b.enabled), result: 'rejected', reason_code: 'VALIDATION_FAILED' },
        payload: { reason: b.reason },
      });
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Wyłączenie oznaczenia "AI" wymaga potwierdzenia ostrzeżenia prawnego (art. 50 AI Act).',
          correlation_id: cid,
          field_errors: [{ field: 'confirm_acknowledged', message: 'Zaznacz potwierdzenie, aby wyłączyć oznaczenie nadawcy.' }],
        }),
      );
    }

    await deps.writer.writeSenderLabel(b.enabled);
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'settings.ai_sender_label.set',
      meta: { from_state: String(from), to_state: String(b.enabled), result: 'applied' },
      payload: { reason: b.reason },
    });
    return reply.code(200).send({ ok: true, enabled: b.enabled });
  });
}
