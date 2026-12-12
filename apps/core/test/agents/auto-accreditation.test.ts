import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryAccreditationRepo } from '../../src/agents/accreditation.js';
import {
  autoAccreditAgent, backfillAccreditations, isAutoAccreditEnabled, memoryAutoAccreditUnit,
  type AutoAccreditAgentInfo, type AutoAccreditStore,
} from '../../src/agents/auto-accreditation.js';

const HUMAN = '11111111-1111-4111-8111-111111111111';
const AGENT = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333331';
const S2 = '33333333-3333-4333-8333-333333333332';
const S3 = '33333333-3333-4333-8333-333333333333';

function setup(opts: { enabled?: boolean; risk?: string; activeSkills?: string[]; status?: string; human?: boolean } = {}) {
  const agents = new Map<string, AutoAccreditAgentInfo>([[AGENT, { agentId: AGENT, status: opts.status ?? 'active', riskClass: opts.risk ?? 'medium', skillIds: [S1, S2, S3] }]]);
  const active = new Set(opts.activeSkills ?? [S1, S2, S3]);
  const store: AutoAccreditStore = {
    findAgent: async (ref) => ('agentId' in ref ? agents.get(ref.agentId) ?? null : null),
    activeSkillIds: async (ids) => ids.filter((i) => active.has(i)),
    humanAccountExists: async (id) => (opts.human ?? true) && id === HUMAN,
    activeAgentIds: async () => [...agents.keys()],
  };
  const repo = new InMemoryAccreditationRepo();
  const audit = new FakeAuditSink();
  const deps = { enabled: opts.enabled ?? true, audit, clock: new FakeClock(new Date('2026-12-09T10:00:00Z')), unit: memoryAutoAccreditUnit(store, repo) };
  const run = () => autoAccreditAgent(deps, { agent: { agentId: AGENT }, actorId: HUMAN, correlationId: 'c-1' });
  return { repo, audit, deps, run };
}

describe('isAutoAccreditEnabled', () => {
  const on = { isEnabled: async () => true };
  const off = { isEnabled: async () => false };
  it('domyslnie OFF: brak serwisu, brak wiersza (OFF) albo przelacznik OFF', async () => {
    expect(await isAutoAccreditEnabled({})).toBe(false);
    expect(await isAutoAccreditEnabled({}, off)).toBe(false);
  });
  it('przelacznik ON w DB wlacza; env 1 albo pusty nie zmienia', async () => {
    expect(await isAutoAccreditEnabled({}, on)).toBe(true);
    expect(await isAutoAccreditEnabled({ ACOS_AUTO_ACCREDIT: '1' }, on)).toBe(true);
    expect(await isAutoAccreditEnabled({ ACOS_AUTO_ACCREDIT: '' }, on)).toBe(true);
  });
  it('env 1 NIE wlacza gdy przelacznik OFF', async () => {
    expect(await isAutoAccreditEnabled({ ACOS_AUTO_ACCREDIT: '1' }, off)).toBe(false);
  });
  it('env 0 i smiec wymuszaja OFF mimo przelacznika ON', async () => {
    expect(await isAutoAccreditEnabled({ ACOS_AUTO_ACCREDIT: '0' }, on)).toBe(false);
    expect(await isAutoAccreditEnabled({ ACOS_AUTO_ACCREDIT: 'true' }, on)).toBe(false);
  });
});

describe('autoAccreditAgent', () => {
  it('ON: nadaje na wszystkie aktywne skille, accredited_by = czlowiek, audyt trigger=auto_policy', async () => {
    const { repo, audit, run } = setup();
    const r = await run();
    expect(r).toMatchObject({ status: 'ok', granted: [S1, S2, S3] });
    const rows = await repo.list(AGENT);
    expect(rows).toHaveLength(3);
    expect(rows.every((x) => x.status === 'active' && x.accreditedBy === HUMAN)).toBe(true);
    expect(audit.entries).toHaveLength(3);
    expect(audit.entries[0]).toMatchObject({ action: 'agent.accreditation.granted', actor: { kind: 'human', id: HUMAN } });
    expect(audit.entries[0]?.meta).toMatchObject({ trigger: 'auto_policy', agent_id: AGENT, result: 'granted' });
    expect(() => validateMeta(audit.entries[0]!.meta)).not.toThrow();
  });

  it('enabled jako funkcja async jest sprawdzane przy kazdym wywolaniu', async () => {
    const { repo, deps } = setup();
    let on = false;
    const d = { ...deps, enabled: async () => on };
    const run = () => autoAccreditAgent(d, { agent: { agentId: AGENT }, actorId: HUMAN });
    expect((await run()).status).toBe('disabled');
    expect(await repo.list(AGENT)).toHaveLength(0);
    on = true;
    expect((await run()).status).toBe('ok');
  });

  it('OFF: nie nadaje niczego i nie pisze audytu', async () => {
    const { repo, audit, run } = setup({ enabled: false });
    expect((await run()).status).toBe('disabled');
    expect(await repo.list(AGENT)).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
  });

  it('critical: nigdy auto', async () => {
    const { repo, audit, run } = setup({ risk: 'critical' });
    expect((await run()).status).toBe('critical_skipped');
    expect(await repo.list(AGENT)).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
  });

  it('skill nieaktywny jest pomijany', async () => {
    const { repo, run } = setup({ activeSkills: [S1] });
    const r = await run();
    expect(r.granted).toEqual([S1]);
    expect(r.skipped).toEqual([S2, S3]);
    expect((await repo.list(AGENT)).map((x) => x.skillId)).toEqual([S1]);
  });

  it('idempotencja: drugie wywolanie nic nie dubluje, zawieszenie nie jest cofane', async () => {
    const { repo, audit, run } = setup();
    await run();
    await repo.suspend(AGENT, S2);
    const again = await run();
    expect(again.granted).toEqual([]);
    expect(audit.entries).toHaveLength(3);
    expect((await repo.list(AGENT)).find((x) => x.skillId === S2)?.status).toBe('suspended');
  });

  it('agent nieaktywny albo konto zatwierdzajacego nieznane: brak akredytacji', async () => {
    expect((await setup({ status: 'inactive' }).run()).status).toBe('not_active');
    const s = setup({ human: false });
    expect((await s.run()).status).toBe('no_actor');
    expect(await s.repo.list(AGENT)).toHaveLength(0);
  });
});

describe('backfillAccreditations', () => {
  it('nadaje zalegle i jest idempotentny', async () => {
    const { repo, deps } = setup();
    const full = { ...deps, listAgents: async () => [AGENT] };
    expect(await backfillAccreditations(full, { actorId: HUMAN })).toMatchObject({ agents: 1, granted: 3 });
    expect(await backfillAccreditations(full, { actorId: HUMAN })).toMatchObject({ agents: 1, granted: 0 });
    expect(await repo.list(AGENT)).toHaveLength(3);
  });
});
