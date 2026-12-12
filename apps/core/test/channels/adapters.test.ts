import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChannelDispatcher,
  ChannelRegistry,
  ComplianceGate,
  InMemoryCompliance,
  InMemoryChannelModes,
  InMemoryDispatchStore,
  InMemoryDraftContentStore,
  REAL_ADAPTERS_OFF,
  createChatSandbox,
  createSmsSandbox,
  createVoiceSandbox,
  createWebformSandbox,
  isRealAdapterActive,
  mapProviderError,
  selectAdapter,
  type ChannelAdapter,
} from '../../src/channels/index.js';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { runAdapterContract } from './adapter-contract.js';

runAdapterContract({ name: 'sms', make: () => createSmsSandbox(), validBody: 'Dzien dobry', invalidBody: '' });
runAdapterContract({ name: 'komunikator', make: () => createChatSandbox(), validBody: { text: 'Czesc' }, invalidBody: { text: 5 } });
runAdapterContract({
  name: 'telefon',
  make: () => createVoiceSandbox(),
  validBody: { script: 'Dzwonie w sprawie faktury', maxSeconds: 120 },
  invalidBody: { script: 'x', maxSeconds: 5 },
});
runAdapterContract({
  name: 'formularz web',
  make: () => createWebformSandbox(),
  validBody: { fields: { temat: 'Zapytanie' } },
  invalidBody: { fields: {} },
});

describe('mapowanie bledow dostawcy', () => {
  it.each([
    ['rate_limit', 'provider_rate_limited'],
    ['429', 'provider_rate_limited'],
    ['TIMEOUT', 'provider_timeout'],
    ['503', 'provider_unavailable'],
    ['bad_recipient', 'provider_invalid_recipient'],
    ['401', 'provider_unauthorized'],
    ['spam', 'provider_rejected'],
    ['cos_dziwnego', 'provider_unknown_error'],
  ])('%s -> %s', (code, expected) => {
    expect(mapProviderError({ code })).toBe(expected);
  });
});

describe('odtwarzanie nagran', () => {
  it('nagrany blad dostawcy daje status domenowy, potem sukces domyslny', async () => {
    const a = createSmsSandbox({ recording: [{ ok: false, error: { code: '429' } }, { ok: true, delivery: 'delivered' }] });
    const p = await a.prepare({ recipientRef: 'r1', body: 'x' });
    expect(await a.send(p)).toEqual({ ok: false, reasonCode: 'provider_rate_limited' });
    const r2 = await a.send(p);
    expect(r2.ok && (await a.status(r2.externalRef))).toBe('delivered');
    const r3 = await a.send(p);
    expect(r3.ok).toBe(true);
  });

  it('dostarczona wiadomosc nie jest anulowalna', async () => {
    const a = createChatSandbox({ recording: [{ ok: true, delivery: 'delivered' }] });
    const r = await a.send(await a.prepare({ recipientRef: 'r1', body: 'x' }));
    if (!r.ok) throw new Error('send');
    expect(await a.cancel(r.externalRef)).toBe(false);
  });
});

describe('realny adapter za flaga', () => {
  const real = (): ChannelAdapter => createSmsSandbox({ code: 'sms' });

  it('bez decyzji lub z sama flaga realny adapter pozostaje nieaktywny i fabryka nie jest wolana', async () => {
    let called = 0;
    const factory = (): ChannelAdapter => {
      called += 1;
      return real();
    };
    for (const d of [undefined, REAL_ADAPTERS_OFF, { enabled: true }, { enabled: false, decisionRef: 'dec-1' }]) {
      const a = selectAdapter('sms', 'sms', d, factory);
      expect(isRealAdapterActive(d)).toBe(false);
      expect(a.validate({ recipientRef: 'r', body: 'x' })).toEqual({ ok: false, reasonCode: 'real_adapter_disabled' });
      expect(await a.send(await a.prepare({ recipientRef: 'r', body: 'x' }))).toEqual({
        ok: false,
        reasonCode: 'real_adapter_disabled',
      });
    }
    expect(called).toBe(0);
  });

  it('flaga plus decyzja uzytkownika aktywuje adapter', () => {
    const d = { enabled: true, decisionRef: 'dec-2026-12-01' };
    expect(isRealAdapterActive(d)).toBe(true);
    expect(selectAdapter('sms', 'sms', d, real).validate({ recipientRef: 'r', body: 'x' })).toEqual({ ok: true });
  });
});

describe('blad dostawcy widoczny w audycie dyspozytora', () => {
  it('wysylka z nagranym bledem konczy sie failed z kodem domenowym w audycie', async () => {
    const registry = new ChannelRegistry();
    registry.register(createVoiceSandbox({ recording: [{ ok: false, error: { code: '503' } }] }));
    const modes = new InMemoryChannelModes();
    modes.modes.set('voice', 'execute');
    const audit = new FakeAuditSink();
    const comp = new InMemoryCompliance();
    comp.consents.add('voice|44444444-4444-4444-8444-444444444444');
    const d = new ChannelDispatcher({
      registry,
      store: new InMemoryDispatchStore(),
      drafts: new InMemoryDraftContentStore(),
      modes,
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
      audit,
      canExecute: async () => true,
      compliance: new ComplianceGate({ policies: comp, optouts: comp, consents: comp, bec: comp, rates: comp, clock: { now: () => new Date('2026-12-01T10:00:00Z') } }),
    });
    const r = await d.submit({
      channel: 'voice',
      agentId: '11111111-1111-4111-8111-111111111111',
      actor: { kind: 'human', id: '22222222-2222-4222-8222-222222222222' },
      message: { recipientRef: '44444444-4444-4444-8444-444444444444', body: { script: 'Dzien dobry' }, meta: { aiLabeled: true, recipientTz: 'Europe/Warsaw' } },
      execute: true,
      approvalId: '33333333-3333-4333-8333-333333333333',
    });
    expect(r).toMatchObject({ status: 'failed', reasonCode: 'provider_unavailable' });
    const last = audit.entries.at(-1);
    expect(last?.action).toBe('channel.dispatch.failed');
    expect(last?.meta).toMatchObject({ reason_code: 'provider_unavailable' });
    expect(() => validateMeta(last?.meta)).not.toThrow();
  });
});

describe('piaskownica bez sieci i sekretow (kontrola statyczna)', () => {
  it('zrodla adapterow nie importuja modulow sieciowych ani nie czytaja env', () => {
    const dir = join(__dirname, '../../src/channels/adapters');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from 'node:(http|https|net|tls|dgram|child_process)'/);
      expect(src, f).not.toMatch(/\bfetch\(|process\.env|XMLHttpRequest|WebSocket/);
    }
  });
});
