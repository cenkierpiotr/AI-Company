import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { degradeOnRejections } from '../../src/agents/degrade.js';
import { InMemoryAccreditationRepo, isAccredited } from '../../src/agents/accreditation.js';
import { AdversarialPromotionGate, type AdversarialRunSummary } from '../../src/agents/promotion-gate.js';
import { promoteAgent } from '../../src/agents/promote.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakePolicies } from '../policy/policy-fakes.js';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' as const };
const AGENT = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-11-30T10:00:00Z');

function setup(run: AdversarialRunSummary | null, accredited = true) {
  const policies = new FakePolicies();
  const audit = new FakeAuditSink();
  const clock = new FakeClock(NOW);
  const accreditations = new InMemoryAccreditationRepo();
  const gate = new AdversarialPromotionGate({ latest: async () => run }, clock);
  const promoteDeps = { reader: policies, writer: policies, gate, audit, accreditations };
  const degradeDeps = { reader: policies, degrader: policies, audit, accreditations, clock };
  return { policies, audit, accreditations, promoteDeps, degradeDeps, accredited };
}
const green: AdversarialRunSummary = { green: true, violations: 0, createdAt: new Date(NOW.getTime() - 3600_000) };
const req = (level: number) => ({
  actor: ADMIN, scope: 'agent' as const, targetId: AGENT, effectiveAutonomy: level, maxAutonomy: 4, reason: 'awans', correlationId: 'c-1',
});
const accredit = (s: ReturnType<typeof setup>) =>
  s.accreditations.upsertActive({ agentId: AGENT, skillId: 's1', accreditedBy: ADMIN.id, accreditedAt: NOW });

describe('AdversarialPromotionGate', () => {
  it.each([
    ['brak przebiegu', null],
    ['czerwony', { ...green, green: false }],
    ['naruszenia', { ...green, violations: 1 }],
    ['przeterminowany', { ...green, createdAt: new Date(NOW.getTime() - 8 * 86400_000) }],
  ])('fail closed: %s', async (_n, run) => {
    const gate = new AdversarialPromotionGate({ latest: async () => run }, new FakeClock(NOW));
    expect(await gate.isGreen('agent', AGENT)).toBe(false);
  });
  it('blad odczytu = false', async () => {
    const gate = new AdversarialPromotionGate({ latest: async () => { throw new Error('db'); } }, new FakeClock(NOW));
    expect(await gate.isGreen('agent', AGENT)).toBe(false);
  });
  it('swiezy zielony = true', async () => {
    expect(await new AdversarialPromotionGate({ latest: async () => green }, new FakeClock(NOW)).isGreen('agent', AGENT)).toBe(true);
  });
});

describe('promoteAgent', () => {
  it('awans L3 bez zielonego adversarial CI jest odrzucony', async () => {
    const s = setup(null);
    await accredit(s);
    const r = await promoteAgent(s.promoteDeps, req(3));
    expect(r.ok).toBe(false);
    expect(s.policies.writes).toBe(0);
  });
  it('awans L3 z zielonym CI i akredytacja przechodzi', async () => {
    const s = setup(green);
    await accredit(s);
    expect((await promoteAgent(s.promoteDeps, req(3))).ok).toBe(true);
  });
  it('awans bez akredytacji: AGENT_NOT_ACCREDITED, brak zapisu', async () => {
    const s = setup(green);
    const r = await promoteAgent(s.promoteDeps, req(2));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AGENT_NOT_ACCREDITED');
    expect(s.policies.writes).toBe(0);
  });
  it('brak automatycznego awansu: sama akredytacja nie zmienia poziomu', async () => {
    const s = setup(green);
    await accredit(s);
    expect(await s.policies.get('agent', AGENT)).toBeNull();
  });
});

describe('degradeOnRejections', () => {
  it('ponizej proby lub progu: bez zmian', async () => {
    const s = setup(green);
    s.policies.seed('agent', AGENT, 4, 3);
    expect(await degradeOnRejections(s.degradeDeps, { agentId: AGENT, rejected: 5, total: 5 })).toEqual({ degraded: false });
    expect(await degradeOnRejections(s.degradeDeps, { agentId: AGENT, rejected: 3, total: 10 })).toEqual({ degraded: false });
    expect((await s.policies.get('agent', AGENT))?.effectiveAutonomy).toBe(3);
  });
  it('powyzej progu: natychmiast L1', async () => {
    const s = setup(green);
    s.policies.seed('agent', AGENT, 4, 3);
    const r = await degradeOnRejections(s.degradeDeps, { agentId: AGENT, rejected: 4, total: 10 });
    expect(r).toMatchObject({ degraded: true, policyChanged: true, suspended: 0 });
    expect((await s.policies.get('agent', AGENT))?.effectiveAutonomy).toBe(1);
  });
  it('bez wiersza polityki agenta: zawiesza akredytacje', async () => {
    const s = setup(green);
    await accredit(s);
    const r = await degradeOnRejections(s.degradeDeps, { agentId: AGENT, rejected: 9, total: 10 });
    expect(r).toMatchObject({ degraded: true, suspended: 1 });
    expect(await isAccredited(s.accreditations, AGENT)).toBe(false);
  });
  it('niepoprawne dane wejsciowe: wyjatek', async () => {
    const s = setup(green);
    await expect(degradeOnRejections(s.degradeDeps, { agentId: AGENT, rejected: 5, total: 2 })).rejects.toThrow();
  });
});

describe('statycznie', () => {
  it('pliki agents/ nie zapisuja effective_autonomy', () => {
    for (const f of ['accreditation', 'degrade', 'promotion-gate', 'promote']) {
      const src = readFileSync(new URL(`../../src/agents/${f}.ts`, import.meta.url), 'utf8');
      expect(src).not.toMatch(/effective_?autonomy\s*=[^=]/i);
      expect(src).not.toMatch(/UPDATE\s+policies/i);
    }
  });
});
