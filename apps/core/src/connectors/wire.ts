// Spiecie konektorow IN/OUT (Z1): trasy webhookow przychodzacych za flaga ACOS_WEBHOOKS_IN_ENABLED (domyslnie off).
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Queryable } from '../safety/counter-store.js';
import type { ChannelAdapter } from '../channels/adapter.js';
import { registerSmsDlrRoutes } from '../channels/adapters/sms-dlr.js';
import {
  InboundWebhookRegistry, PgDedupStore, isInboundWebhooksEnabled, registerInboundWebhookRoutes, type EnqueueOutbox,
} from '../webhooks/inbound/index.js';

type Env = Record<string, string | undefined>;

/** Zapis zdarzenia przychodzacego do outboxa; nadawca = integracja (nie czlowiek), treść oznaczona jako untrusted. */
export function outboxEnqueue(db: Queryable): EnqueueOutbox {
  return async (subject, envelope) => {
    const id = randomUUID();
    const full = {
      ...envelope,
      id,
      actor: { kind: 'system', id: 'inbound-webhooks' },
      idempotency_key: `${String(envelope['route'])}:${String(envelope['eventId'])}`,
    };
    await db.query('INSERT INTO outbox (subject, envelope) VALUES ($1, $2::jsonb)', [subject, JSON.stringify(full)]);
  };
}

export interface InboundWiring {
  registry: InboundWebhookRegistry;
}

/** Rejestruje trasy; bez flagi odpowiada 404 WEBHOOKS_IN_DISABLED. Dostawcy dopisuja trasy do `registry` (np. registerSmsDlrRoutes). */
export function wireInboundWebhooks(
  app: FastifyInstance, env: Env, db: Queryable, now: () => Date, registry: InboundWebhookRegistry = new InboundWebhookRegistry(),
): InboundWiring {
  registerInboundWebhookRoutes(
    app,
    isInboundWebhooksEnabled(env) ? { registry, handlerDeps: { dedup: new PgDedupStore(db), enqueue: outboxEnqueue(db), now } } : undefined,
  );
  return { registry };
}

/**
 * Trasy DLR bramki SMS (K20). Rejestruje tylko gdy wlaczone sa OBIE flagi: ACOS_WEBHOOKS_IN_ENABLED i ACOS_SMS_GATEWAY_ENABLED
 * (domyslnie wylaczone). Trasa dostawcy powstaje tylko, gdy jego sekret jest w srodowisku (ACOS_SMSAPI_DLR_SECRET,
 * ACOS_TWILIO_AUTH_TOKEN + ACOS_TWILIO_DLR_URL). Zwraca liczbe zarejestrowanych tras.
 */
export function wireSmsDlr(registry: InboundWebhookRegistry, env: Env, adapter: ChannelAdapter | undefined): number {
  if (!adapter || !isInboundWebhooksEnabled(env) || env['ACOS_SMS_GATEWAY_ENABLED'] !== '1') return 0;
  const smsapi = env['ACOS_SMSAPI_DLR_SECRET'];
  const token = env['ACOS_TWILIO_AUTH_TOKEN'];
  const url = env['ACOS_TWILIO_DLR_URL'];
  const twilio = token && url ? { authToken: token, url } : undefined;
  if (!smsapi && !twilio) return 0;
  registerSmsDlrRoutes({ registry, adapter, ...(smsapi ? { smsapi: { dlrSecret: smsapi } } : {}), ...(twilio ? { twilio } : {}) });
  return (smsapi ? 1 : 0) + (twilio ? 1 : 0);
}
