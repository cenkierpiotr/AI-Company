import { headers, type JetStreamClient, type PubAck } from 'nats';
import { guardPublish, type AuditSink, type PublishableEnvelope } from './guard.js';

export type PublishResult = { ok: true; ack: PubAck } | { ok: false; reason: string };

// Publikacja zawsze z Nats-Msg-Id = envelope.id (deduplikacja okna strumienia) po walidacji tematu.
export async function publishEnvelope(
  js: JetStreamClient,
  subject: string,
  envelope: PublishableEnvelope,
  audit: AuditSink,
): Promise<PublishResult> {
  const check = await guardPublish(subject, envelope, audit);
  if (!check.ok) return { ok: false, reason: check.reason };
  const h = headers();
  h.set('Nats-Msg-Id', envelope.id);
  const ack = await js.publish(subject, new TextEncoder().encode(JSON.stringify(envelope)), { headers: h });
  return { ok: true, ack };
}
