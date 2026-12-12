import { checkPublishAllowed, type ActorKind, type PublishCheck } from '@acos/contracts';

export interface PublishableEnvelope {
  id: string;
  actor: { kind: ActorKind; id: string };
  idempotency_key: string;
}

// Ujscie audytu (docelowo audit/append.ts z T09); wpis zawiera tylko metadane.
export type AuditSink = (entry: Record<string, unknown>) => Promise<void>;

export async function guardPublish(
  subject: string,
  envelope: PublishableEnvelope,
  audit: AuditSink,
): Promise<PublishCheck> {
  const r = checkPublishAllowed(envelope.actor.kind, subject);
  if (!r.ok) {
    await audit({
      action: 'bus.publish_rejected',
      subject,
      actor_kind: envelope.actor.kind,
      actor_id: envelope.actor.id,
      envelope_id: envelope.id,
      reason: r.reason,
    });
  }
  return r;
}

// Dedup po idempotency_key po stronie konsumenta (redelivery JetStream jest at-least-once).
export class IdempotencyGuard {
  private readonly done = new Set<string>();
  private readonly inflight = new Map<string, Promise<void>>();

  async once(key: string, handler: () => Promise<void>): Promise<boolean> {
    if (this.done.has(key)) return false;
    const running = this.inflight.get(key);
    if (running) {
      await running.catch(() => undefined);
      return false;
    }
    const p = handler();
    this.inflight.set(key, p);
    try {
      await p;
      this.done.add(key);
      return true;
    } finally {
      this.inflight.delete(key);
    }
  }
}
