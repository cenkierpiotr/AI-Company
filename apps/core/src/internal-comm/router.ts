import { EVT_INTERNAL_MESSAGE, intentSubject, type Envelope } from '@acos/contracts';
import { z } from 'zod';
import type { PolicyDecision } from '../policy/engine.js';
import type { InternalCommService } from './service.js';
import type { InternalCommStore } from './store.js';

// Temat intencji wiadomosci wewnetrznej (agent do agenta/czlowieka w watku).
export const INTERNAL_SEND_TYPE = intentSubject('internal', 'send');

export type InternalSendDecision =
  | { status: 'delivered'; messageId: string; subject: string }
  | { status: 'rejected'; rule: string; error: string };

export interface RoutedEngine {
  decide(env: Envelope): Promise<PolicyDecision | InternalSendDecision>;
}

const PayloadSchema = z.strictObject({
  thread_id: z.string().min(1),
  to: z.strictObject({ kind: z.enum(['agent', 'human']), id: z.string().min(1) }),
});

const bare = (urn: string): string => urn.replace(/^urn:uuid:/, '');

// Kieruje intent.internal.send do InternalCommService, reszte intencji do silnika polityk.
export class InternalSendRouter implements RoutedEngine {
  constructor(
    private readonly deps: {
      engine: { decide(env: Envelope): Promise<PolicyDecision> };
      comm: InternalCommService;
      store: InternalCommStore;
    },
  ) {}

  async decide(env: Envelope): Promise<PolicyDecision | InternalSendDecision> {
    if (env.type !== INTERNAL_SEND_TYPE) return this.deps.engine.decide(env);
    const messageId = bare(env.id);
    // Idempotencja: ponowne dostarczenie tej samej koperty nie tworzy drugiej wiadomosci.
    const existing = await this.deps.store.getLineage(messageId);
    if (existing) return { status: 'delivered', messageId, subject: EVT_INTERNAL_MESSAGE };
    const parsed = PayloadSchema.safeParse(env.payload);
    if (!parsed.success) {
      return { status: 'rejected', rule: 'invalid_payload', error: 'Nieprawidlowy ladunek intent.internal.send.' };
    }
    if (env.actor.kind === 'system') {
      return { status: 'rejected', rule: 'sender_kind', error: 'Nadawca musi byc agentem lub czlowiekiem.' };
    }
    const res = await this.deps.comm.send({
      messageId,
      threadId: parsed.data.thread_id,
      sender: { kind: env.actor.kind, id: env.actor.id },
      recipient: parsed.data.to,
      causationId: bare(env.causation_id),
      taintSources: env.taint.sources,
      correlationId: bare(env.correlation_id),
    });
    if (!res.ok) return { status: 'rejected', rule: res.rule, error: res.error.message };
    return { status: 'delivered', messageId, subject: res.message.subject };
  }
}
