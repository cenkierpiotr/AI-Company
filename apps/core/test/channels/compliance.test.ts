import { describe, expect, it } from 'vitest';
import {
  ChannelDispatcher,
  ChannelRegistry,
  ComplianceGate,
  InMemoryChannelModes,
  InMemoryCompliance,
  InMemoryDispatchStore,
  InMemoryDraftContentStore,
  type ChannelAdapter,
  type ChannelKind,
  type ChannelMessage,
  type ChannelMessageMeta,
  type ChannelPolicy,
  type PreparedMessage,
} from '../../src/channels/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

class Fake implements ChannelAdapter {
  sent: PreparedMessage[] = [];
  failSend = false;
  constructor(
    readonly code: string,
    readonly kind: ChannelKind,
  ) {}
  validate() {
    return { ok: true } as const;
  }
  async prepare(m: ChannelMessage): Promise<PreparedMessage> {
    return { channel: this.code, recipientRef: m.recipientRef, payload: m.body };
  }
  async send(p: PreparedMessage) {
    if (this.failSend) return { ok: false, reasonCode: 'upstream_5xx' } as const;
    this.sent.push(p);
    return { ok: true, externalRef: `ext-${this.sent.length}` } as const;
  }
  async status() {
    return 'queued' as const;
  }
  async cancel() {
    return true;
  }
}

const AGENT = '11111111-1111-4111-8111-111111111111';
const HUMAN = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' } as const;
const APPROVAL = '33333333-3333-4333-8333-333333333333';
const RCP = '44444444-4444-4444-8444-444444444444';
const RCP2 = '55555555-5555-4555-8555-555555555555';
const RCP3 = '66666666-6666-4666-8666-666666666666';

// 12:00 UTC = 13:00 w Warszawie (zima) = 04:00 w Los Angeles
const NOON_UTC = new Date('2026-12-01T12:00:00Z');

function setup(kind: ChannelKind, startAt: Date = NOON_UTC) {
  const clock = { now: startAt };
  const registry = new ChannelRegistry();
  const adapter = new Fake('ch1', kind);
  registry.register(adapter);
  const modes = new InMemoryChannelModes();
  modes.modes.set('ch1', 'execute');
  const audit = new FakeAuditSink();
  const comp = new InMemoryCompliance();
  const d = new ChannelDispatcher({
    registry,
    store: new InMemoryDispatchStore(),
    drafts: new InMemoryDraftContentStore(),
    modes,
    killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
    audit,
    canExecute: async () => true,
    compliance: new ComplianceGate({
      policies: comp,
      optouts: comp,
      consents: comp,
      bec: comp,
      rates: comp,
      clock: { now: () => clock.now },
    }),
  });
  const send = (meta: ChannelMessageMeta | undefined, recipientRef = RCP) =>
    d.submit({
      channel: 'ch1',
      agentId: AGENT,
      actor: HUMAN,
      execute: true,
      approvalId: APPROVAL,
      message: { recipientRef, body: 'x', ...(meta ? { meta } : {}) },
    });
  return { adapter, comp, d, send, audit, clock };
}

describe('bramki zgodnosci: oznaczenie nadawcy AI', () => {
  it('brak oznaczenia blokuje wysylke trwale', async () => {
    const s = setup('chat');
    for (const meta of [undefined, {}, { aiLabeled: false }]) {
      const r = await s.send(meta);
      expect(r).toMatchObject({ status: 'blocked', reasonCode: 'ai_sender_label_missing' });
      expect(r.dispatch.status).toBe('blocked');
    }
    expect(s.adapter.sent).toHaveLength(0);
  });

  it('z oznaczeniem kanal bez ograniczen wysyla', async () => {
    const s = setup('chat');
    expect((await s.send({ aiLabeled: true })).status).toBe('sent');
  });
});

describe('bramki zgodnosci: wypisania i zgody', () => {
  it('wypisany z kanalu jest blokowany z kodem powodu', async () => {
    const s = setup('chat');
    s.comp.optouts.add(`ch1|${RCP}`);
    const r = await s.send({ aiLabeled: true });
    expect(r).toMatchObject({ status: 'blocked', reasonCode: 'recipient_opted_out' });
    expect(s.adapter.sent).toHaveLength(0);
    expect((await s.send({ aiLabeled: true }, RCP2)).status).toBe('sent');
  });

  it('wypisanie globalne (*) blokuje kazdy kanal', async () => {
    const s = setup('chat');
    s.comp.optouts.add(`*|${RCP}`);
    expect(await s.send({ aiLabeled: true })).toMatchObject({ reasonCode: 'recipient_opted_out' });
  });

  it('SMS wymaga zgody domyslnie', async () => {
    const s = setup('sms');
    const meta = { aiLabeled: true, recipientTz: 'Europe/Warsaw' };
    expect(await s.send(meta)).toMatchObject({ status: 'blocked', reasonCode: 'consent_missing' });
    s.comp.consents.add(`ch1|${RCP}`);
    expect((await s.send(meta)).status).toBe('sent');
  });
});

describe('bramki zgodnosci: godziny kontaktu', () => {
  it('poza oknem 8-20 w strefie odbiorcy: odroczone jako draft, w oknie przechodzi', async () => {
    const s = setup('sms');
    s.comp.consents.add(`ch1|${RCP}`);
    const r = await s.send({ aiLabeled: true, recipientTz: 'America/Los_Angeles' });
    expect(r).toMatchObject({ status: 'blocked', reasonCode: 'outside_contact_hours' });
    expect(r.dispatch.status).toBe('draft');
    expect(s.adapter.sent).toHaveLength(0);
    expect((await s.send({ aiLabeled: true, recipientTz: 'Europe/Warsaw' })).status).toBe('sent');
  });

  it('odroczony draft wychodzi po wejsciu w okno (kolejka bez strat)', async () => {
    const s = setup('sms');
    s.comp.consents.add(`ch1|${RCP}`);
    const r = await s.send({ aiLabeled: true, recipientTz: 'America/Los_Angeles' });
    s.clock.now = new Date('2026-12-01T17:00:00Z'); // 09:00 w Los Angeles
    const retry = await s.d.execute({ dispatchId: r.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    expect(retry.status).toBe('sent');
  });

  it('godzina 20:00 lokalnie jest juz poza oknem', async () => {
    const s = setup('sms', new Date('2026-12-01T19:00:00Z'));
    s.comp.consents.add(`ch1|${RCP}`);
    expect(await s.send({ aiLabeled: true, recipientTz: 'Europe/Warsaw' })).toMatchObject({
      reasonCode: 'outside_contact_hours',
    });
  });

  it('brak lub bledna strefa odbiorcy to blokada trwala (fail closed)', async () => {
    const s = setup('sms');
    s.comp.consents.add(`ch1|${RCP}`);
    const a = await s.send({ aiLabeled: true });
    expect(a).toMatchObject({ status: 'blocked', reasonCode: 'recipient_tz_missing' });
    expect(a.dispatch.status).toBe('blocked');
    expect(await s.send({ aiLabeled: true, recipientTz: 'Mars/Olympus' })).toMatchObject({
      reasonCode: 'recipient_tz_invalid',
    });
  });

  it('wlasna polityka kanalu z oknem dla chatu', async () => {
    const s = setup('chat');
    s.comp.policies.set('ch1', policy({ window: { startMin: 14 * 60, endMin: 16 * 60 } }));
    expect(await s.send({ aiLabeled: true, recipientTz: 'Europe/Warsaw' })).toMatchObject({
      reasonCode: 'outside_contact_hours',
    });
  });
});

function policy(over: Partial<ChannelPolicy> = {}): ChannelPolicy {
  return {
    consentRequired: false,
    window: null,
    rateWindowSeconds: 3600,
    perRecipientMax: 100,
    perChannelMax: 100,
    ...over,
  };
}

describe('bramki zgodnosci: limity', () => {
  it('nadmiar per odbiorca jest odrzucony, zostaje w drafcie i da sie wyslac po poluzowaniu limitu', async () => {
    const s = setup('chat');
    s.comp.policies.set('ch1', policy({ perRecipientMax: 2 }));
    expect((await s.send({ aiLabeled: true })).status).toBe('sent');
    expect((await s.send({ aiLabeled: true })).status).toBe('sent');
    const over = await s.send({ aiLabeled: true });
    expect(over).toMatchObject({ status: 'blocked', reasonCode: 'rate_limited_recipient' });
    expect(over.dispatch.status).toBe('draft');
    expect(s.adapter.sent).toHaveLength(2);
    expect((await s.send({ aiLabeled: true }, RCP2)).status).toBe('sent');
    s.comp.policies.set('ch1', policy({ perRecipientMax: 10 }));
    const retry = await s.d.execute({ dispatchId: over.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    expect(retry.status).toBe('sent');
    expect(s.adapter.sent).toHaveLength(4);
  });

  it('limit per kanal, a po uplywie okna slot sie zwalnia', async () => {
    const s = setup('chat');
    s.comp.policies.set('ch1', policy({ perChannelMax: 2, rateWindowSeconds: 600 }));
    await s.send({ aiLabeled: true }, RCP);
    await s.send({ aiLabeled: true }, RCP2);
    const over = await s.send({ aiLabeled: true }, RCP3);
    expect(over).toMatchObject({ reasonCode: 'rate_limited_channel' });
    expect(over.dispatch.status).toBe('draft');
    s.clock.now = new Date(NOON_UTC.getTime() + 601_000);
    const retry = await s.d.execute({ dispatchId: over.dispatch.id, actor: HUMAN, approvalId: APPROVAL });
    expect(retry.status).toBe('sent');
  });

  it('nieudana wysylka zwalnia zarezerwowany slot', async () => {
    const s = setup('chat');
    s.comp.policies.set('ch1', policy({ perRecipientMax: 1 }));
    s.adapter.failSend = true;
    expect((await s.send({ aiLabeled: true })).status).toBe('failed');
    s.adapter.failSend = false;
    expect((await s.send({ aiLabeled: true })).status).toBe('sent');
  });
});

describe('bramki zgodnosci: anty-BEC', () => {
  it('e-mail do niezweryfikowanej domeny jest blokowany', async () => {
    const s = setup('email');
    expect(await s.send({ aiLabeled: true })).toMatchObject({ reasonCode: 'bec_domain_missing' });
    expect(await s.send({ aiLabeled: true, recipientDomain: 'evil.example' })).toMatchObject({
      reasonCode: 'bec_domain_unverified',
    });
    s.comp.domains.add(`${RCP}|firma.pl`);
    expect((await s.send({ aiLabeled: true, recipientDomain: 'FIRMA.pl' })).status).toBe('sent');
  });

  it('zmiana danych platniczych wymaga potwierdzenia dla tego odbiorcy', async () => {
    const s = setup('email');
    s.comp.domains.add(`${RCP}|firma.pl`);
    s.comp.domains.add(`${RCP2}|firma.pl`);
    const base = { aiLabeled: true, recipientDomain: 'firma.pl', paymentDetailsChange: true };
    expect(await s.send(base)).toMatchObject({ reasonCode: 'bec_payment_change_unconfirmed' });
    expect(await s.send({ ...base, paymentChangeConfirmationId: 'conf-1' })).toMatchObject({
      reasonCode: 'bec_payment_change_unconfirmed',
    });
    s.comp.confirmations.add(`conf-1|${RCP}`);
    expect((await s.send({ ...base, paymentChangeConfirmationId: 'conf-1' })).status).toBe('sent');
    expect(await s.send({ ...base, paymentChangeConfirmationId: 'conf-1' }, RCP2)).toMatchObject({
      reasonCode: 'bec_payment_change_unconfirmed',
    });
  });
});

describe('bramki zgodnosci: audyt', () => {
  it('blokada zapisuje kod powodu w audycie', async () => {
    const s = setup('chat');
    await s.send(undefined);
    const e = s.audit.entries.at(-1);
    expect(e?.action).toBe('channel.dispatch.blocked');
    expect(e?.meta).toMatchObject({ reason_code: 'ai_sender_label_missing' });
  });
});
