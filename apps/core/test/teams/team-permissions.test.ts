import { describe, expect, it } from 'vitest';
import { InMemoryAccreditationRepo } from '../../src/agents/accreditation.js';
import {
  assignTaskToMember,
  effectiveMemberPermissions,
  intersectPermissions,
  teamPermissions,
  type TeamMember,
} from '../../src/teams/index.js';

const human = (id: string, permissions: string[]): TeamMember => ({ personId: id, kind: 'human', role: 'member', permissions });
const agent = (id: string, permissions: string[], manifestPermissions: string[]): TeamMember => ({
  personId: id,
  kind: 'agent',
  role: 'member',
  permissions,
  manifestPermissions,
});

describe('intersectPermissions', () => {
  it('przecina zbiory, deduplikuje, zwraca posortowane', () => {
    expect(intersectPermissions([['b', 'a', 'a', 'c'], ['c', 'a'], ['a', 'c', 'z']])).toEqual(['a', 'c']);
  });
  it('pusta lista zbiorow i rozlaczne zbiory daja pusty wynik', () => {
    expect(intersectPermissions([])).toEqual([]);
    expect(intersectPermissions([['a'], ['b']])).toEqual([]);
  });
});

describe('uprawnienia czlonka i zespolu', () => {
  it('agent nigdy ponad manifestem', () => {
    const a = agent('a1', ['read', 'write', 'pay'], ['read', 'write']);
    expect(effectiveMemberPermissions(a)).toEqual(['read', 'write']);
  });
  it('agent bez manifestu nie ma zadnych uprawnien', () => {
    const a: TeamMember = { personId: 'a2', kind: 'agent', role: 'member', permissions: ['read'] };
    expect(effectiveMemberPermissions(a)).toEqual([]);
  });
  it('czlowiek ma wlasne uprawnienia', () => {
    expect(effectiveMemberPermissions(human('h1', ['x', 'y']))).toEqual(['x', 'y']);
  });
  it('zespol = przeciecie efektywnych uprawnien czlonkow, agent nie poszerza', () => {
    const members = [human('h1', ['read', 'write', 'pay']), agent('a1', ['read', 'write', 'pay'], ['read'])];
    expect(teamPermissions(members)).toEqual(['read']);
  });
  it('pusty zespol nie ma uprawnien', () => {
    expect(teamPermissions([])).toEqual([]);
  });
});

describe('przypisanie zadania', () => {
  const clock = { now: () => new Date('2026-12-01T00:00:00Z') };
  const accreditedRepo = async (agentId: string): Promise<InMemoryAccreditationRepo> => {
    const repo = new InMemoryAccreditationRepo();
    await repo.upsertActive({ agentId, skillId: 's1', accreditedBy: 'adm', accreditedAt: clock.now() });
    return repo;
  };

  it('odrzuca agenta bez akredytacji: AGENT_NOT_ACCREDITED', async () => {
    const r = await assignTaskToMember({ accreditations: new InMemoryAccreditationRepo() }, agent('a1', [], []), 'c-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AGENT_NOT_ACCREDITED');
  });
  it('odrzuca agenta z zawieszona akredytacja', async () => {
    const repo = await accreditedRepo('a1');
    await repo.suspend('a1', null);
    const r = await assignTaskToMember({ accreditations: repo }, agent('a1', [], []), 'c-2');
    expect(r.ok).toBe(false);
  });
  it('przyjmuje akredytowanego agenta', async () => {
    const r = await assignTaskToMember({ accreditations: await accreditedRepo('a1') }, agent('a1', [], []), 'c-3');
    expect(r.ok).toBe(true);
  });
  it('czlowieka przyjmuje bez akredytacji', async () => {
    const r = await assignTaskToMember({ accreditations: new InMemoryAccreditationRepo() }, human('h1', []), 'c-4');
    expect(r.ok).toBe(true);
  });
});
