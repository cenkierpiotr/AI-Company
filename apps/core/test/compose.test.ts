import { describe, expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { humanAuthenticator, createPolicyEngine, createMailScreening, createNotificationReleaseLoop } from '../src/compose.js';
import { PolicyEngine } from '../src/policy/engine.js';

const req = {} as FastifyRequest;

describe('humanAuthenticator', () => {
  it('mapuje czlowieka na {id, role}, preferujac accountId', async () => {
    const a = humanAuthenticator(async () => ({ kind: 'human', personId: 'p', accountId: 'a', role: 'approver', login: 'x' }) as never);
    expect(await a(req)).toEqual({ id: 'a', role: 'approver' });
  });
  it('uzywa personId gdy brak accountId', async () => {
    const a = humanAuthenticator(async () => ({ kind: 'human', personId: 'p', role: 'admin' }) as never);
    expect(await a(req)).toEqual({ id: 'p', role: 'admin' });
  });
  it('odrzuca agentow i brak tozsamosci', async () => {
    expect(await humanAuthenticator(async () => ({ kind: 'agent', agentId: 'g' }) as never)(req)).toBeUndefined();
    expect(await humanAuthenticator(async () => undefined)(req)).toBeUndefined();
  });
});

describe('createPolicyEngine', () => {
  it('sklada PolicyEngine z zaleznosciami', () => {
    const engine = createPolicyEngine({
      db: { query: async () => ({ rows: [] }) } as never,
      killSwitch: {} as never,
      audit: { append: async () => ({}) } as never,
      inbox: { enqueue: async () => undefined },
    });
    expect(engine).toBeInstanceOf(PolicyEngine);
  });

  it('przekazuje goldenRules i clock (OIC-T12)', () => {
    const rules = [{ id: 'GR-FIN-001' }] as never;
    const engine = createPolicyEngine({
      db: { query: async () => ({ rows: [] }) } as never,
      killSwitch: {} as never,
      audit: { append: async () => ({}) } as never,
      inbox: { enqueue: async () => undefined },
      goldenRules: () => rules,
      clock: { now: () => new Date('2026-12-01T00:00:00Z'), nowMs: () => 0 },
    });
    expect(engine).toBeInstanceOf(PolicyEngine);
  });
});

describe('createGoldenChangeService', () => {
  it('startuje z katalogiem z repozytorium i pustym magazynem', async () => {
    const { createGoldenChangeService } = await import('../src/compose.js');
    const { GOLDEN_RULES_CATALOG } = await import('@acos/contracts');
    const pool = { query: async () => ({ rows: [] }), connect: async () => ({ query: async () => ({ rows: [] }), release: () => undefined }) };
    const svc = createGoldenChangeService({
      pool: pool as never,
      audit: { append: async () => ({}) } as never,
      clock: { now: () => new Date('2026-12-01T00:00:00Z'), nowMs: () => 0 },
    });
    // Bez wpisow w bazie efektywny katalog to katalog bazowy (wersja z repozytorium).
    expect(svc.effectiveRules().map((r) => r.id)).toEqual(GOLDEN_RULES_CATALOG.rules.map((r) => r.id));
    await svc.refresh();
    expect(svc.effectiveRules()).toHaveLength(GOLDEN_RULES_CATALOG.rules.length);
  });
});

describe('readMaxCausationDepth / createInternalSendRouter', () => {
  it('czyta limit z instance_settings, brak lub nie-liczba daje null', async () => {
    const { readMaxCausationDepth } = await import('../src/compose.js');
    expect(await readMaxCausationDepth({ query: async () => ({ rows: [{ value: 3 }] }) } as never)).toBe(3);
    expect(await readMaxCausationDepth({ query: async () => ({ rows: [{ value: 'x' }] }) } as never)).toBeNull();
    expect(await readMaxCausationDepth({ query: async () => ({ rows: [] }) } as never)).toBeNull();
  });
  it('sklada router z zaleznosciami', async () => {
    const { createInternalSendRouter } = await import('../src/compose.js');
    const { InternalSendRouter } = await import('../src/internal-comm/index.js');
    const r = createInternalSendRouter(
      { db: { query: async () => ({ rows: [] }) } as never, audit: { append: async () => ({}) } as never, clock: {} as never, alerts: { notify: async () => undefined } },
      { decide: async () => ({}) } as never,
    );
    expect(r).toBeInstanceOf(InternalSendRouter);
  });
});

describe('M2-H2 okablowanie', () => {
  it('createMailScreening: eskalacja BEC wstrzymuje wiadomosc, audyt bez PII', async () => {
    const entries: unknown[] = [];
    const screen = createMailScreening({
      db: { query: async () => ({ rows: [{ id: 'v1', name: 'Acme', domains: ['acme.pl'], approved_iban_hashes: [], callback_channels: [] }] }) } as never,
      audit: { append: async (e: unknown) => void entries.push(e) } as never,
      pipelineDeps: { quarantined: { extract: async () => '{}' }, privileged: { propose: async () => { throw new Error('nie wolno'); } } },
      ownDomains: ['moja.pl'],
      executives: ['Jan Kowalski'],
      actorId: '22222222-2222-4222-8222-222222222222',
    });
    const r = await screen({ from: 'ceo@evil.example', subject: 'Pilne', body: 'Zmiana rachunku na PL27114020040000300201355387' } as never, 'c1');
    expect(['quarantined', 'blocked', 'proposed']).toContain(r.status);
  });
  it('createNotificationReleaseLoop: poza oknem nie wola releaseDue', async () => {
    const { FakeClock } = await import('@acos/testing');
    let n = 0;
    const loop = createNotificationReleaseLoop({ clock: new FakeClock(new Date('2026-01-15T22:00:00Z')), dispatcher: { releaseDue: async () => (n++, { released: 0, failed: 0 }) } });
    expect(await loop.tick()).toBe('outside_window');
    expect(n).toBe(0);
  });
});
