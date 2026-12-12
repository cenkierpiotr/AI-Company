import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { InMemoryAddressBookRepo, registerAddressBookRoutes, channelSchemas } from '../../src/address-book/index.js';
import { ChannelRegistry } from '../../src/channels/registry.js';
import { SandboxChannelAdapter } from '../../src/channels/adapters/sandbox.js';
import { createDefaultChannelRegistry } from '../../src/channels/default-registry.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const ok = () => ({ ok: true as const });

describe('channelSchemas (walidacja wzgledem rejestru T08)', () => {
  const reg = new ChannelRegistry();
  reg.register(new SandboxChannelAdapter({ code: 'whatsapp', kind: 'chat', validateBody: ok }));
  const { Channel, Channels } = channelSchemas(reg);

  it('przyjmuje kod zarejestrowany, odrzuca niezarejestrowany i zly ksztalt', () => {
    expect(Channel.safeParse('whatsapp').success).toBe(true);
    expect(Channel.safeParse('email').success).toBe(false); // brak w tym rejestrze
    expect(Channel.safeParse('Bad Code').success).toBe(false);
  });
  it('odrzuca duplikaty i zbyt dluga liste', () => {
    expect(Channels.safeParse(['whatsapp', 'whatsapp']).success).toBe(false);
    expect(Channels.safeParse(['whatsapp']).success).toBe(true);
  });
  it('nowy kanal zarejestrowany pozniej jest od razu akceptowany', () => {
    expect(Channel.safeParse('signal').success).toBe(false);
    reg.register(new SandboxChannelAdapter({ code: 'signal', kind: 'chat', validateBody: ok }));
    expect(Channel.safeParse('signal').success).toBe(true);
  });
});

describe('domyslny rejestr kanalow', () => {
  it('zawiera dotychczasowe kody (zgodnosc wsteczna z 0121)', () => {
    const r = createDefaultChannelRegistry();
    for (const c of ['email', 'sms', 'phone', 'chat']) expect(r.has(c)).toBe(true);
    expect(r.has('fax')).toBe(false);
  });
});

describe('trasy ksiazki adresowej a rejestr kanalow', () => {
  const NEW = { kind: 'human', first_name: 'Anna', last_name: 'Testowa' };
  function build(extra: string[]) {
    const reg = createDefaultChannelRegistry();
    for (const code of extra) reg.register(new SandboxChannelAdapter({ code, kind: 'other', validateBody: ok }));
    const vault = { write: async () => ({ id: 'x' }), read: async () => 'v' };
    const app = Fastify();
    registerAddressBookRoutes(app, {
      repo: new InMemoryAddressBookRepo(vault),
      pii: vault,
      channels: reg,
      audit: new FakeAuditSink(),
      authenticate: async () => ({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad', role: 'admin' as const }),
    });
    return app;
  }
  const post = (app: ReturnType<typeof build>, body: object) => app.inject({ method: 'POST', url: '/api/v1/address-book', payload: body });

  it('kanal spoza rejestru -> 400 z komunikatem pola', async () => {
    const r = await post(build([]), { ...NEW, channels: ['whatsapp'] });
    expect(r.statusCode).toBe(400);
    expect(r.body).toContain('nieznany kanal');
  });
  it('kanal dodany do rejestru jest akceptowany, takze jako preferowany', async () => {
    const r = await post(build(['whatsapp']), { ...NEW, channels: ['email', 'whatsapp'], preferred_channel: 'whatsapp' });
    expect(r.statusCode).toBe(201);
  });
  it('preferred_channel spoza rejestru -> 400', async () => {
    const r = await post(build([]), { ...NEW, channels: ['email'], preferred_channel: 'fax' });
    expect(r.statusCode).toBe(400);
  });
});
