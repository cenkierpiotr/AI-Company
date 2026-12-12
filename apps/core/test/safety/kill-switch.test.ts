import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService, killSwitchGate } from '../../src/safety/kill-switch.js';
import { registerKillSwitchRoute, type AdminIdentity } from '../../src/safety/routes.js';

function setup() {
  const audit = new FakeAuditSink();
  const store = new InMemoryKillSwitchStore();
  const svc = new KillSwitchService(store, audit);
  return { audit, store, svc };
}

describe('KillSwitchService', () => {
  it('globalny kill-switch halt-uje każdy cel, wyłączenie przywraca', async () => {
    const { svc } = setup();
    expect(await svc.isHalted({ agentId: 'a1', connectorId: 'c1' })).toBeNull();
    await svc.engage({ scope: 'global' }, { kind: 'human', id: 'u1' }, 'incydent');
    expect((await svc.isHalted({ agentId: 'a1' }))?.scope).toBe('global');
    await svc.disengage({ scope: 'global' }, { kind: 'human', id: 'u1' }, 'koniec');
    expect(await svc.isHalted({ agentId: 'a1' })).toBeNull();
  });

  it('scope agent i connector dotyczą tylko swojego celu', async () => {
    const { svc } = setup();
    await svc.engage({ scope: 'agent', targetId: 'a1' }, { kind: 'human', id: 'u1' }, 'r');
    expect(await svc.isHalted({ agentId: 'a1' })).not.toBeNull();
    expect(await svc.isHalted({ agentId: 'a2' })).toBeNull();
    await svc.engage({ scope: 'connector', targetId: 'c1' }, { kind: 'human', id: 'u1' }, 'r');
    expect(await svc.isHalted({ connectorId: 'c1' })).not.toBeNull();
    expect(await svc.isHalted({ connectorId: 'c2' })).toBeNull();
  });

  it('każde włączenie i wyłączenie trafia do AuditSink', async () => {
    const { svc, audit } = setup();
    await svc.engage({ scope: 'global' }, { kind: 'human', id: 'u1' }, 'powód');
    await svc.disengage({ scope: 'global' }, { kind: 'human', id: 'u1' }, 'ok');
    expect(audit.entries.map((e) => e.action)).toEqual(['safety.kill_switch.engaged', 'safety.kill_switch.disengaged']);
    expect(audit.entries[0]).toMatchObject({ actor: { kind: 'human', id: 'u1' }, meta: { scope: 'global', result: 'engaged' } });
    expect(audit.entries[0]?.meta).not.toHaveProperty('reason');
    expect(audit.entries[1]?.meta).toMatchObject({ result: 'released' });
  });

  it('scope global bez targetu, pozostałe wymagają targetu', async () => {
    const { svc } = setup();
    const by = { kind: 'human' as const, id: 'u1' };
    await expect(svc.engage({ scope: 'agent' }, by, 'r')).rejects.toThrow(/target/);
    await expect(svc.engage({ scope: 'global', targetId: 'x' }, by, 'r')).rejects.toThrow(/target/);
  });

  it('ponowne włączenie jest idempotentne i nie dubluje wpisu aktywnego', async () => {
    const { svc, store } = setup();
    const by = { kind: 'human' as const, id: 'u1' };
    await svc.engage({ scope: 'global' }, by, 'r');
    await svc.engage({ scope: 'global' }, by, 'r');
    expect(await store.listActive()).toHaveLength(1);
  });
});

describe('kontrakt meta audytu (prawdziwe validateMeta, bez Postgresa)', () => {
  it('meta z engage/disengage przechodzi validateMeta i nie niesie wolnego tekstu', async () => {
    const { svc, audit } = setup();
    const by = { kind: 'human' as const, id: 'u1' };
    await svc.engage({ scope: 'agent', targetId: 'a1' }, by, 'wolny tekst z danymi osobowymi');
    await svc.disengage({ scope: 'agent', targetId: 'a1' }, by, 'inny wolny tekst');
    await svc.disengage({ scope: 'agent', targetId: 'a1' }, by, 'ponownie');
    expect(audit.entries).toHaveLength(3);
    for (const e of audit.entries) {
      expect(() => validateMeta(e.meta)).not.toThrow();
      expect(JSON.stringify(e.meta)).not.toMatch(/wolny|tekst|ponownie/);
    }
    expect(audit.entries.map((e) => e.meta?.['result'])).toEqual(['engaged', 'released', 'noop']);
  });
});

describe('killSwitchGate (punkt kontrolny dla policy-engine)', () => {
  it('po włączeniu globalnego odrzuca każdą intencję w < 1 s', async () => {
    const { svc } = setup();
    await svc.engage({ scope: 'global' }, { kind: 'human', id: 'u1' }, 'r');
    const t0 = Date.now();
    const res = await killSwitchGate(svc, { agentId: 'a9' });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('FORBIDDEN');
  });

  it('bez kill-switcha przepuszcza', async () => {
    const { svc } = setup();
    expect((await killSwitchGate(svc, { agentId: 'a9' })).ok).toBe(true);
  });
});

describe('POST /admin/kill-switch', () => {
  async function app(identity: AdminIdentity | undefined) {
    const { svc, audit } = setup();
    const f = Fastify();
    registerKillSwitchRoute(f, { service: svc, authenticate: async () => identity });
    return { f, svc, audit };
  }
  const body = { action: 'engage', scope: 'global', reason: 'test' };

  it('401 bez uwierzytelnienia', async () => {
    const { f } = await app(undefined);
    expect((await f.inject({ method: 'POST', url: '/admin/kill-switch', payload: body })).statusCode).toBe(401);
  });

  it('403 dla roli innej niż admin', async () => {
    for (const role of ['approver', 'viewer'] as const) {
      const { f, svc } = await app({ id: 'u2', role });
      const res = await f.inject({ method: 'POST', url: '/admin/kill-switch', payload: body });
      expect(res.statusCode).toBe(403);
      expect(await svc.isHalted({})).toBeNull();
    }
  });

  it('400 dla niepoprawnego ciała', async () => {
    const { f } = await app({ id: 'u1', role: 'admin' });
    const res = await f.inject({ method: 'POST', url: '/admin/kill-switch', payload: { action: 'x' } });
    expect(res.statusCode).toBe(400);
  });

  it('admin włącza i wyłącza, audyt dostaje oba zdarzenia', async () => {
    const { f, svc, audit } = await app({ id: 'u1', role: 'admin' });
    expect((await f.inject({ method: 'POST', url: '/admin/kill-switch', payload: body })).statusCode).toBe(200);
    expect(await svc.isHalted({})).not.toBeNull();
    const off = await f.inject({
      method: 'POST',
      url: '/admin/kill-switch',
      payload: { action: 'disengage', scope: 'global', reason: 'koniec' },
    });
    expect(off.statusCode).toBe(200);
    expect(await svc.isHalted({})).toBeNull();
    expect(audit.entries).toHaveLength(2);
    expect(audit.entries[0]?.actor).toEqual({ kind: 'human', id: 'u1' });
  });
});

import {
  InMemoryAgentDirectory,
  CosignRequired,
  InMemoryApprovalVerifier,
  normalizeAgentRef,
} from '../../src/safety/kill-switch.js';

describe('A1: normalizacja, mapa nazwa->UUID, klasy ryzyka', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const CRIT = '22222222-2222-4222-8222-222222222222';
  const by = { kind: 'human' as const, id: 'u1' };
  function mk() {
    const audit = new FakeAuditSink();
    const store = new InMemoryKillSwitchStore();
    const directory = new InMemoryAgentDirectory(
      new Map([
        ['sales agent', { id: ID, risk: 'medium' as const }],
        ['cfo agent', { id: CRIT, risk: 'critical' as const }],
      ]),
    );
    const svc = new KillSwitchService(store, audit, { directory, approvals: new InMemoryApprovalVerifier() });
    return { audit, store, svc };
  }

  it('normalizeAgentRef: trim, małe litery, zwinięte spacje', () => {
    expect(normalizeAgentRef('  Sales   AGENT ')).toBe('sales agent');
  });

  it('isHalted ignoruje wielkość liter i białe znaki', async () => {
    const { svc } = setup();
    await svc.engage({ scope: 'agent', targetId: ' ABC-1 ' }, by, 'r');
    expect(await svc.isHalted({ agentId: 'abc-1' })).not.toBeNull();
    expect(await svc.isHalted({ agentId: 'ABC-1 ' })).not.toBeNull();
  });

  it('engage po nazwie zapisuje UUID, nazwa tylko w reasonie', async () => {
    const { svc, store } = mk();
    await svc.engage({ scope: 'agent', targetId: 'Sales  Agent' }, by, 'incydent');
    const [r] = await store.listActive();
    expect(r?.targetId).toBe(ID);
    expect(r?.reason).toContain('sales agent');
    expect(await svc.isHalted({ agentId: ID.toUpperCase() })).not.toBeNull();
  });

  it('nieznany agent: błąd', async () => {
    const { svc } = mk();
    await expect(svc.engage({ scope: 'agent', targetId: 'nie ma' }, by, 'r')).rejects.toThrow('nieznany agent');
  });

  it('critical: wniosek pierwszego admina, potwierdzenie przez innego; low/medium bez tego', async () => {
    const { svc, audit } = mk();
    const by2 = { kind: 'human' as const, id: 'u2' };
    const t = { scope: 'agent' as const, targetId: 'cfo agent' };
    const err = await svc.engage(t, by, 'r').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CosignRequired);
    const code = (err as CosignRequired).code;
    await expect(svc.engage(t, by, 'r', code)).rejects.toThrow('kod potwierdzenia');
    await expect(svc.engage(t, by2, 'r', 'zly')).rejects.toThrow('kod potwierdzenia');
    await svc.engage(t, by2, 'r', code);
    await expect(svc.engage(t, by2, 'r', code)).rejects.toThrow('kod potwierdzenia');
    await svc.engage({ scope: 'agent', targetId: 'sales agent' }, by, 'r');
    expect(audit.entries.map((e) => e.meta?.['risk_class'])).toEqual(['critical', 'medium']);
  });

  it('disengage po nazwie zwalnia switch zapisany jako UUID', async () => {
    const { svc } = mk();
    await svc.engage({ scope: 'agent', targetId: 'sales agent' }, by, 'r');
    await svc.disengage({ scope: 'agent', targetId: 'SALES AGENT' }, by, 'ok');
    expect(await svc.isHalted({ agentId: ID })).toBeNull();
  });
});
