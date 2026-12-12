import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { validateMeta } from '../../src/audit/meta.js';
import { InMemoryAiRegister } from '../../src/compliance/ai-register.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import {
  accreditAgent, InMemoryAccreditationRepo, isAccredited, PgAccreditationRepo, requireAccreditation, suspendAccreditation,
} from '../../src/agents/accreditation.js';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' };
const AGENT = '22222222-2222-4222-8222-222222222222';
const SKILL = '33333333-3333-4333-8333-333333333333';

function setup(skillActive = true, registered = true) {
  const repo = new InMemoryAccreditationRepo();
  const register = new InMemoryAiRegister();
  if (registered) register.link(AGENT, 'sys-1');
  const audit = new FakeAuditSink();
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const deps = { repo, register, skills: { isActive: async () => skillActive }, audit, clock };
  const req = (over: Record<string, unknown> = {}) => ({ actor: ADMIN, agentId: AGENT, skillId: SKILL, correlationId: 'c-1', ...over });
  return { repo, audit, deps, req };
}

describe('accreditAgent', () => {
  it('agent bez akredytacji nie dziala (AGENT_NOT_ACCREDITED)', async () => {
    const { repo } = setup();
    const r = await requireAccreditation(repo, AGENT, 'c-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AGENT_NOT_ACCREDITED');
  });

  it('admin akredytuje agenta wpisanego do rejestru; audyt ma poprawne meta', async () => {
    const { repo, audit, deps, req } = setup();
    expect((await accreditAgent(deps, req())).ok).toBe(true);
    expect(await isAccredited(repo, AGENT)).toBe(true);
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]?.action).toBe('agent.accreditation.granted');
    expect(() => validateMeta(audit.entries[0]!.meta)).not.toThrow();
  });

  it('rola inna niz admin: FORBIDDEN, nic nie zapisane', async () => {
    const { repo, deps, req } = setup();
    const r = await accreditAgent(deps, req({ actor: { id: ADMIN.id, role: 'approver' } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
    expect(await isAccredited(repo, AGENT)).toBe(false);
  });

  it('brak wpisu w rejestrze systemow AI: AI_SYSTEM_NOT_REGISTERED', async () => {
    const { repo, deps, req } = setup(true, false);
    const r = await accreditAgent(deps, req());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AI_SYSTEM_NOT_REGISTERED');
    expect(await isAccredited(repo, AGENT)).toBe(false);
  });

  it('nieaktywny skill: VALIDATION_FAILED', async () => {
    const { deps, req } = setup(false);
    const r = await accreditAgent(deps, req());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('suspendAccreditation', () => {
  it('zawiesza wszystkie aktywne akredytacje i audytuje jako system', async () => {
    const { repo, audit, deps, req } = setup();
    await accreditAgent(deps, req());
    const n = await suspendAccreditation({ repo, audit, clock: deps.clock }, { agentId: AGENT, trigger: 'rejection_threshold' });
    expect(n).toBe(1);
    expect(await isAccredited(repo, AGENT)).toBe(false);
    const last = audit.entries[audit.entries.length - 1]!;
    expect(last.action).toBe('agent.accreditation.suspended');
    expect(() => validateMeta(last.meta)).not.toThrow();
  });
});

describe('PgAccreditationRepo (strukturalnie, bez DB)', () => {
  it('upsert i suspend uzywaja parametryzowanego SQL', async () => {
    const calls: string[] = [];
    const db = { query: async (q: string) => { calls.push(q.replace(/\s+/g, ' ')); return { rows: [{ id: 'x' }] }; } };
    const repo = new PgAccreditationRepo(db as never);
    await repo.upsertActive({ agentId: AGENT, skillId: SKILL, accreditedBy: ADMIN.id, accreditedAt: new Date(0) });
    expect(await repo.suspend(AGENT, null, new Date(0))).toBe(1);
    expect(calls[0]).toMatch(/ON CONFLICT \(agent_id, skill_id\) DO UPDATE/);
    expect(calls[1]).toMatch(/SET status = 'suspended'/);
  });
});
