import { InMemorySecretStore } from '@acos/crypto';
import { ReplayTransport } from '@acos/connector-sdk';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { createSmsapiAdapter } from '../../src/channels/adapters/sms-smsapi.js';
import { smsapiDlrToken } from '../../src/channels/adapters/sms-smsapi.js';
import { registerSmsDlrRoutes } from '../../src/channels/adapters/sms-dlr.js';
import { createDefaultChannelRegistry } from '../../src/channels/default-registry.js';
import { InboundWebhookRegistry, InMemoryDedupStore, registerInboundWebhookRoutes } from '../../src/webhooks/inbound/index.js';
import type { SmsStatusEvent } from '../../src/channels/telephony/types.js';

const NOW = new Date('2026-12-12T10:00:00Z');

describe('K20 trasy DLR (Z1)', { timeout: 60000 }, () => {
  it('SMSAPI GET z poprawnym tokenem: applyDlr, sink i odpowiedz OK; zly token 401; GET bez acceptGet 405', async () => {
    const adapter = createSmsapiAdapter({
      transport: new ReplayTransport([]), secrets: new InMemorySecretStore(),
      resolver: { numberFor: async () => null, refForNumber: async () => null }, from: 'Test',
    });
    const seen: SmsStatusEvent[] = [];
    const registry = new InboundWebhookRegistry();
    registerSmsDlrRoutes({
      registry, adapter, smsapi: { dlrSecret: 's3' },
      sink: { call: async () => undefined, smsStatus: async (e) => void seen.push(e), smsReply: async () => undefined },
    });
    registry.register({ route: 'inny', verifier: { verify: () => ({ ok: true, eventId: 'x' }) }, subject: 'evt.test.x' });
    const app = Fastify();
    registerInboundWebhookRoutes(app, {
      registry,
      handlerDeps: { dedup: new InMemoryDedupStore(), enqueue: async () => undefined, now: () => NOW },
    });
    await app.ready();
    const k = smsapiDlrToken('s3');
    const ok = await app.inject({ method: 'GET', url: `/api/v1/webhooks-in/sms-smsapi?k=${k}&MsgId=m1&status_name=DELIVERED` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('OK');
    expect(seen).toHaveLength(1);
    expect(seen[0]?.messageId).toBe('m1');
    const bad = await app.inject({ method: 'GET', url: '/api/v1/webhooks-in/sms-smsapi?k=zly&MsgId=m1&status_name=DELIVERED' });
    expect(bad.statusCode).toBe(401);
    const get405 = await app.inject({ method: 'GET', url: '/api/v1/webhooks-in/inny' });
    expect(get405.statusCode).toBe(405);
    const post = await app.inject({
      method: 'POST', url: '/api/v1/webhooks-in/sms-smsapi', payload: `k=${k}&MsgId=m2&status_name=DELIVERED`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expect(post.body).toBe('OK');
    await app.close();
  });

  it('rejestr domyslny: bez decyzji kod sms to nieaktywny stub, z decyzja realny adapter', () => {
    const real = createSmsapiAdapter({
      transport: new ReplayTransport([]), secrets: new InMemorySecretStore(),
      resolver: { numberFor: async () => null, refForNumber: async () => null }, from: 'Test',
    });
    const off = createDefaultChannelRegistry({}, { sms: { decision: undefined, factory: () => real } });
    expect((off.get('sms') as { sandbox?: boolean }).sandbox).toBe(false);
    expect(off.get('sms')?.validate({} as never).ok).toBe(false);
    const on = createDefaultChannelRegistry({}, { sms: { decision: { enabled: true, decisionRef: 'DEC-1' }, factory: () => real } });
    expect(on.get('sms')).toBe(real);
  });
});
