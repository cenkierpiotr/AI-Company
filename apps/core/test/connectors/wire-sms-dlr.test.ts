import { InMemorySecretStore } from '@acos/crypto';
import { ReplayTransport } from '@acos/connector-sdk';
import { describe, expect, it } from 'vitest';
import { createSmsapiAdapter } from '../../src/channels/adapters/sms-smsapi.js';
import { wireSmsDlr } from '../../src/connectors/wire.js';
import { InboundWebhookRegistry } from '../../src/webhooks/inbound/index.js';

const adapter = createSmsapiAdapter({
  transport: new ReplayTransport([]), secrets: new InMemorySecretStore(),
  resolver: { numberFor: async () => null, refForNumber: async () => null }, from: 'Test',
});
const on = { ACOS_WEBHOOKS_IN_ENABLED: '1', ACOS_SMS_GATEWAY_ENABLED: '1' };

describe('wireSmsDlr (K20, domyslnie wylaczone)', () => {
  it('bez flag lub bez sekretu nie rejestruje tras', () => {
    for (const env of [{}, { ACOS_WEBHOOKS_IN_ENABLED: '1', ACOS_SMSAPI_DLR_SECRET: 's' }, { ACOS_SMS_GATEWAY_ENABLED: '1', ACOS_SMSAPI_DLR_SECRET: 's' }, { ...on }]) {
      const r = new InboundWebhookRegistry();
      expect(wireSmsDlr(r, env, adapter)).toBe(0);
      expect(r.get('sms-smsapi')).toBeUndefined();
    }
    expect(wireSmsDlr(new InboundWebhookRegistry(), { ...on, ACOS_SMSAPI_DLR_SECRET: 's' }, undefined)).toBe(0);
  });

  it('z obiema flagami i sekretami rejestruje trasy smsapi i twilio', () => {
    const r = new InboundWebhookRegistry();
    const n = wireSmsDlr(r, { ...on, ACOS_SMSAPI_DLR_SECRET: 's', ACOS_TWILIO_AUTH_TOKEN: 't', ACOS_TWILIO_DLR_URL: 'https://example.test/x' }, adapter);
    expect(n).toBe(2);
    expect(r.get('sms-smsapi')).toBeDefined();
    expect(r.get('sms-twilio')).toBeDefined();
  });
});
