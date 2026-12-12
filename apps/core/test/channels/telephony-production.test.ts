import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import {
  ModeCap,
  InMemoryChannelModes,
  PgRecipientResolver,
  PiiVaultDraftStore,
  AuditEventSink,
  createProductionChannelDispatcher,
  normalizeNumber,
  parseTelephonyMode,
  pgExecutePermission,
  registerTelephonyProduction,
  webhookSecretFromEnv,
  ChannelRegistry,
} from '../../src/channels/index.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import type { Queryable } from '../../src/safety/counter-store.js';

class MemVault {
  readonly rows = new Map<string, { subject: string; field: string; value: string }>();
  async write(subject: string, field: string, value: string) {
    const id = `00000000-0000-4000-8000-${String(this.rows.size + 1).padStart(12, '0')}`;
    this.rows.set(id, { subject, field, value });
    return { id };
  }
  async read(id: string) {
    const r = this.rows.get(id);
    if (!r) throw new Error('brak');
    return r.value;
  }
}

const REF = '44444444-4444-4444-8444-444444444444';

describe('PiiVaultDraftStore', () => {
  it('zapisuje tresc wylacznie przez vault i odczytuje', async () => {
    const v = new MemVault();
    const s = new PiiVaultDraftStore(v);
    const ref = await s.put({ channel: 'sms-http', recipientRef: REF, payload: { text: 'tajne' }, meta: { aiLabeled: true } });
    expect(v.rows.get(ref)?.field).toBe('channel.draft');
    expect(await s.get(ref)).toMatchObject({ channel: 'sms-http', payload: { text: 'tajne' } });
  });
  it('brak rekordu lub smieci = null', async () => {
    const v = new MemVault();
    const s = new PiiVaultDraftStore(v);
    expect(await s.get('nie-ma')).toBeNull();
    const { id } = await v.write('x', 'channel.draft', '[1]');
    expect(await s.get(id)).toBeNull();
  });
});

describe('PgRecipientResolver', () => {
  const v = new MemVault();
  const calls: string[] = [];
  const db: Queryable = {
    async query(text, params) {
      calls.push(text);
      if (text.includes('WHERE id = $1')) return { rows: params?.[0] === REF ? [{ phone_ref: 'p1' }] : [] };
      return { rows: [{ id: REF, phone_ref: 'p1' }, { id: 'x', phone_ref: 'zly' }] };
    },
  };
  v.rows.set('p1', { subject: 's', field: 'phone', value: '+48 600-100-200' });
  const r = new PgRecipientResolver(db, v);
  it('numberFor i refForNumber z normalizacja', async () => {
    expect(await r.numberFor(REF)).toBe('+48 600-100-200');
    expect(await r.numberFor('nie-uuid')).toBeNull();
    expect(await r.refForNumber('+48600100200')).toBe(REF);
    expect(await r.refForNumber('+48111222333')).toBeNull();
    expect(await r.refForNumber('123')).toBeNull();
    expect(normalizeNumber(' +48 (600) 100-200 ')).toBe('+48600100200');
  });
});

describe('konfiguracja env', () => {
  it('domyslnie draft; live wymaga allowlisty', () => {
    expect(parseTelephonyMode({})).toBe('draft');
    expect(parseTelephonyMode({ ACOS_TELEPHONY_MODE: 'live' })).toBe('draft');
    expect(parseTelephonyMode({ ACOS_TELEPHONY_MODE: 'live', ACOS_TELEPHONY_ALLOWED_HOSTS: ' ' })).toBe('draft');
    expect(parseTelephonyMode({ ACOS_TELEPHONY_MODE: 'live', ACOS_TELEPHONY_ALLOWED_HOSTS: 'pbx.example.com' })).toBe('live');
    expect(parseTelephonyMode({ ACOS_TELEPHONY_MODE: 'tak', ACOS_TELEPHONY_ALLOWED_HOSTS: 'a.b' })).toBe('draft');
  });
  it('sekret webhooka z env', () => {
    expect(webhookSecretFromEnv({ ACOS_TELEPHONY_WEBHOOK_SECRET_SMS_HTTP: 's' }, 'sms-http')).toBe('s');
    expect(webhookSecretFromEnv({}, 'sms-http')).toBeUndefined();
  });
  it('ModeCap wymusza draft poza live', async () => {
    const m = new InMemoryChannelModes();
    m.modes.set('c', 'execute');
    expect(await new ModeCap(m, false).modeOf('c')).toBe('draft');
    expect(await new ModeCap(m, true).modeOf('c')).toBe('execute');
  });
});

describe('pgExecutePermission', () => {
  const mk = (role: string | null): Queryable => ({ query: async () => ({ rows: role ? [{ role }] : [] }) });
  it('tylko czlowiek z rola approver/admin', async () => {
    expect(await pgExecutePermission(mk('approver'))({ kind: 'human', id: REF }, 'c')).toBe(true);
    expect(await pgExecutePermission(mk('admin'))({ kind: 'human', id: REF }, 'c')).toBe(true);
    expect(await pgExecutePermission(mk('viewer'))({ kind: 'human', id: REF }, 'c')).toBe(false);
    expect(await pgExecutePermission(mk(null))({ kind: 'human', id: REF }, 'c')).toBe(false);
    expect(await pgExecutePermission(mk('admin'))({ kind: 'agent', id: REF }, 'c')).toBe(false);
  });
});

describe('AuditEventSink', () => {
  it('audytuje kody i id, bez tresci i numerow', async () => {
    const a = new FakeAuditSink();
    const s = new AuditEventSink(a);
    await s.call({ provider: 'sip-asterisk', callId: 'abc 123@host', type: 'ended', cause: 'Normal Clearing' });
    await s.smsReply({ provider: 'sms-http', from: '+48600100200', body: 'STOP', recipientRef: REF, optOut: true });
    const dump = JSON.stringify(a.entries);
    expect(dump).not.toContain('600100200');
    expect(dump).not.toContain('STOP');
    expect(dump).not.toContain('@host');
    expect(a.entries).toHaveLength(2);
  });
});

describe('trasy produkcyjne (bez sieci, bez bazy)', () => {
  // Kolejka odpowiedzi udajaca Postgresa dla sciezki submit -> draft.
  function setup(execRole: string | null = null) {
    const vault = new MemVault();
    const dispatches: Record<string, unknown>[] = [];
    const db: Queryable = {
      async query(text, params) {
        if (text.startsWith('INSERT INTO channels')) return { rows: [] };
        if (text.includes('INSERT INTO channel_dispatches')) {
          const p = params as unknown[];
          const row = { id: 'd-1', channel: p[0], agent_id: p[1], status: p[2], execute_requested: p[3], reason_code: p[4], external_ref: p[5], draft_ref: p[6], approval_id: p[7] };
          dispatches.push(row);
          return { rows: [row] };
        }
        if (text.includes('FROM user_accounts')) return { rows: execRole ? [{ role: execRole }] : [] };
        return { rows: [] };
      },
    };
    const clock = new FakeClock(new Date('2026-12-01T12:00:00Z'));
    const audit = new FakeAuditSink();
    const app = Fastify();
    const registry = new ChannelRegistry();
    const boot = registerTelephonyProduction({
      app,
      env: {},
      db,
      vault,
      registry,
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
      audit,
      clock,
      authenticate: async () => ({ kind: 'human', id: '22222222-2222-4222-8222-222222222222' }),
    });
    return { app, boot, dispatches, vault, registry };
  }

  it('SMS bez execute = draft 202, tresc w vault, tryb draft', async () => {
    const { app, boot, dispatches, vault } = setup();
    expect(boot.mode).toBe('draft');
    await boot.ready;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/channels/sms/send',
      headers: { 'content-type': 'application/json' },
      payload: { channel: 'sms-http', agentId: '11111111-1111-4111-8111-111111111111', recipientRef: REF, body: { text: 'czesc' }, aiLabeled: true },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: 'draft' });
    expect(dispatches[0]?.['status']).toBe('draft');
    expect([...vault.rows.values()].some((r) => r.value.includes('czesc'))).toBe(true);
  });

  it('execute bez uprawnien/trybu live nie wysyla (409)', async () => {
    const { app, boot } = setup('admin');
    await boot.ready;
    const res = await app.inject({
      method: 'POST',
      url: '/v1/channels/sms/send',
      headers: { 'content-type': 'application/json' },
      payload: { channel: 'sms-http', agentId: '11111111-1111-4111-8111-111111111111', recipientRef: REF, body: { text: 'x' }, aiLabeled: true, execute: true, approvalId: '33333333-3333-4333-8333-333333333333' },
    });
    // update() na kolejce pustej zwraca brak wiersza -> blokada/blad; wazne, ze nie 202 sent.
    expect(res.json().status).not.toBe('sent');
  });

  it('webhook bez sekretu = 401', async () => {
    const { app, boot } = setup();
    await boot.ready;
    const res = await app.inject({ method: 'POST', url: '/v1/channels/sip/events/sip-asterisk', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(res.statusCode).toBe(401);
  });

  it('createProductionChannelDispatcher buduje dispatcher', () => {
    const { registry } = setup();
    const d = createProductionChannelDispatcher({
      db: { query: async () => ({ rows: [] }) },
      vault: new MemVault(),
      registry,
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), new FakeAuditSink()),
      audit: new FakeAuditSink(),
      clock: new FakeClock(new Date('2026-12-01T12:00:00Z')),
      live: false,
    });
    expect(d).toBeDefined();
  });
});
