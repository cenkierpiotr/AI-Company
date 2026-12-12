import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';
import {
  ChannelDispatcher,
  ChannelRegistry,
  ComplianceGate,
  InMemoryCompliance,
  InMemoryChannelModes,
  InMemoryDispatchStore,
  InMemoryDraftContentStore,
  UnknownChannelError,
  type ChannelAdapter,
  type ChannelMessage,
  type PreparedMessage,
} from '../../src/channels/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

class FakeAdapter implements ChannelAdapter {
  sent: PreparedMessage[] = [];
  cancelled: string[] = [];
  failSend = false;
  constructor(
    readonly code: string,
    readonly kind: ChannelAdapter['kind'] = 'chat',
  ) {}
  validate(msg: ChannelMessage) {
    return msg.body ? ({ ok: true } as const) : ({ ok: false, reasonCode: 'empty_body' } as const);
  }
  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    return { channel: this.code, recipientRef: msg.recipientRef, payload: msg.body };
  }
  async send(p: PreparedMessage) {
    if (this.failSend) return { ok: false, reasonCode: 'upstream_5xx' } as const;
    this.sent.push(p);
    return { ok: true, externalRef: `ext-${this.sent.length}` } as const;
  }
  async status() {
    return 'queued' as const;
  }
  async cancel(ref: string) {
    this.cancelled.push(ref);
    return true;
  }
}

const FIXED = new Date('2026-12-01T12:00:00Z');
const AGENT = '11111111-1111-4111-8111-111111111111';
const HUMAN = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' } as const;
const APPROVAL = '33333333-3333-4333-8333-333333333333';
const msg: ChannelMessage = {
  recipientRef: '44444444-4444-4444-8444-444444444444',
  body: 'tresc',
  meta: { aiLabeled: true },
};

function setup(allow = true) {
  const registry = new ChannelRegistry();
  const adapter = new FakeAdapter('chat-main');
  registry.register(adapter);
  const modes = new InMemoryChannelModes();
  const audit = new FakeAuditSink();
  const ksStore = new InMemoryKillSwitchStore();
  const killSwitch = new KillSwitchService(ksStore, audit);
  const store = new InMemoryDispatchStore();
  const comp = new InMemoryCompliance();
  const d = new ChannelDispatcher({
    registry,
    store,
    drafts: new InMemoryDraftContentStore(),
    modes,
    killSwitch,
    audit,
    canExecute: async () => allow,
    compliance: new ComplianceGate({ policies: comp, optouts: comp, consents: comp, bec: comp, rates: comp, clock: { now: () => FIXED } }),
  });
  return { registry, adapter, modes, audit, killSwitch, store, d, comp };
}

const base = { channel: 'chat-main', agentId: AGENT, actor: HUMAN, message: msg };

describe('ChannelDispatcher: draft domyslnie', () => {
  it('bez flagi execute konczy sie draftem i brakiem wysylki, nawet w trybie execute', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const r = await s.d.submit(base);
    expect(r.status).toBe('draft');
    expect(s.adapter.sent).toHaveLength(0);
    expect(s.audit.entries.at(-1)?.action).toBe('channel.dispatch.draft');
  });

  it('execute bez zatwierdzenia jest blokowane', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const r = await s.d.submit({ ...base, execute: true });
    expect(r).toMatchObject({ status: 'blocked', reasonCode: 'approval_missing' });
    expect(s.adapter.sent).toHaveLength(0);
  });

  it('execute bez uprawnienia lub przy trybie draft w connector_settings jest blokowane', async () => {
    const denied = setup(false);
    denied.modes.modes.set('chat-main', 'execute');
    expect(await denied.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ reasonCode: 'permission_denied' });
    const draftMode = setup();
    expect(await draftMode.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ reasonCode: 'channel_mode_draft' });
    expect(draftMode.adapter.sent).toHaveLength(0);
  });

  it('pelna sciezka: flaga + zatwierdzenie + uprawnienie + tryb execute = wysylka i audyt', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const r = await s.d.submit({ ...base, execute: true, approvalId: APPROVAL });
    expect(r.status).toBe('sent');
    expect(s.adapter.sent).toHaveLength(1);
    expect(r.dispatch.externalRef).toBe('ext-1');
    expect(s.audit.entries.at(-1)?.action).toBe('channel.dispatch.sent');
  });

  it('draft mozna wyslac pozniej po zatwierdzeniu, ponowne execute jest idempotentne', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const draft = await s.d.submit(base);
    const a = await s.d.execute({ dispatchId: draft.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    const b = await s.d.execute({ dispatchId: draft.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    expect(a.status).toBe('sent');
    expect(b.status).toBe('sent');
    expect(s.adapter.sent).toHaveLength(1);
  });
});

describe('ChannelDispatcher: kill-switch per kanal', () => {
  it('aktywny switch kanalu blokuje wysylke, powod w audycie, inne kanaly dzialaja', async () => {
    const s = setup();
    const other = new FakeAdapter('chat-other');
    s.registry.register(other);
    s.modes.modes.set('chat-main', 'execute');
    s.modes.modes.set('chat-other', 'execute');
    await s.killSwitch.engage({ scope: 'connector', targetId: 'chat-main' }, HUMAN, 'incydent');
    const r = await s.d.submit({ ...base, execute: true, approvalId: APPROVAL });
    expect(r).toMatchObject({ status: 'blocked', reasonCode: 'kill_switch_connector' });
    expect(s.adapter.sent).toHaveLength(0);
    const last = s.audit.entries.at(-1)!;
    expect(last.action).toBe('channel.dispatch.blocked');
    expect(last.meta).toMatchObject({ reason_code: 'kill_switch_connector', target_id: 'chat-main' });
    const ok = await s.d.submit({ ...base, channel: 'chat-other', execute: true, approvalId: APPROVAL });
    expect(ok.status).toBe('sent');
  });

  it('globalny i agentowy kill-switch tez blokuja, a zwolnienie przywraca wysylke', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    await s.killSwitch.engage({ scope: 'global' }, HUMAN, 'stop');
    expect(await s.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ reasonCode: 'kill_switch_global' });
    await s.killSwitch.disengage({ scope: 'global' }, HUMAN, 'koniec');
    await s.killSwitch.engage({ scope: 'agent', targetId: AGENT }, HUMAN, 'agent');
    expect(await s.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ reasonCode: 'kill_switch_agent' });
    await s.killSwitch.disengage({ scope: 'agent', targetId: AGENT }, HUMAN, 'koniec');
    expect((await s.d.submit({ ...base, execute: true, approvalId: APPROVAL })).status).toBe('sent');
  });

  it('kill-switch wlaczony miedzy draftem a execute blokuje (sprawdzany tuz przed wysylka)', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const draft = await s.d.submit(base);
    await s.killSwitch.engage({ scope: 'connector', targetId: 'chat-main' }, HUMAN, 'stop');
    const r = await s.d.execute({ dispatchId: draft.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    expect(r.status).toBe('blocked');
    expect(s.adapter.sent).toHaveLength(0);
  });
});

describe('ChannelDispatcher: rejestr i bledy', () => {
  it('nowy kanal zarejestrowany w rejestrze dziala bez zmian w rdzeniu', async () => {
    const s = setup();
    const sms = new FakeAdapter('sms-pl', 'sms');
    s.registry.register(sms);
    s.modes.modes.set('sms-pl', 'execute');
    // SMS: domyslna polityka wymaga zgody i okna godzin (12:00 UTC to 13:00 w Warszawie).
    s.comp.consents.add(`sms-pl|${msg.recipientRef}`);
    const smsMsg = { ...msg, meta: { aiLabeled: true, recipientTz: 'Europe/Warsaw' } };
    const r = await s.d.submit({ ...base, message: smsMsg, channel: 'sms-pl', execute: true, approvalId: APPROVAL });
    expect(r.status).toBe('sent');
    expect(sms.sent).toHaveLength(1);
    expect(s.registry.list().map((c) => c.code)).toEqual(['chat-main', 'sms-pl']);
  });

  it('rejestr odrzuca duplikat i zly kod, nieznany kanal rzuca', async () => {
    const s = setup();
    expect(() => s.registry.register(new FakeAdapter('chat-main'))).toThrow(/juz zarejestrowany/);
    expect(() => s.registry.register(new FakeAdapter('Zly Kod'))).toThrow(/Niepoprawny/);
    await expect(s.d.submit({ ...base, channel: 'nie-ma' })).rejects.toBeInstanceOf(UnknownChannelError);
  });

  it('walidacja adaptera blokuje z kodem, awaria wysylki daje failed, wyjatek adaptera nie wycieka', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    expect(await s.d.submit({ ...base, message: { ...msg, body: '' } })).toMatchObject({ status: 'blocked', reasonCode: 'empty_body' });
    s.adapter.failSend = true;
    expect(await s.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ status: 'failed', reasonCode: 'upstream_5xx' });
    s.adapter.send = async () => {
      throw new Error('boom');
    };
    expect(await s.d.submit({ ...base, execute: true, approvalId: APPROVAL })).toMatchObject({ status: 'failed', reasonCode: 'adapter_error' });
  });

  it('cancel: draft i wyslana wiadomosc (przez adapter)', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    const draft = await s.d.submit(base);
    expect(await s.d.cancel(draft.dispatch.id, HUMAN)).toBe(true);
    expect((await s.d.status(draft.dispatch.id))?.status).toBe('cancelled');
    const sent = await s.d.submit({ ...base, execute: true, approvalId: APPROVAL });
    expect(await s.d.cancel(sent.dispatch.id, HUMAN)).toBe(true);
    expect(s.adapter.cancelled).toEqual(['ext-1']);
  });

  it('meta audytu przechodzi allowliste (bez PII, bez tresci)', async () => {
    const s = setup();
    s.modes.modes.set('chat-main', 'execute');
    await s.d.submit(base);
    await s.d.submit({ ...base, execute: true, approvalId: APPROVAL });
    for (const e of s.audit.entries.filter((x) => x.action.startsWith('channel.'))) {
      expect(() => validateMeta(e.meta)).not.toThrow();
      expect(JSON.stringify(e)).not.toContain('tresc');
    }
  });
});
