import { describe, expect, it } from 'vitest';
import { InMemoryAccreditationRepo, resolveAccreditedAutonomy } from '../../src/agents/accreditation.js';
import { FakePolicies } from '../policy/policy-fakes.js';

const AGENT = 'a1';

async function level(manifest: number, policy: number, accredited = true) {
  const policies = new FakePolicies();
  policies.seed('instance', null, 4, policy);
  const accreditations = new InMemoryAccreditationRepo();
  if (accredited) await accreditations.upsertActive({ agentId: AGENT, skillId: 's1', accreditedBy: 'u', accreditedAt: new Date(0) });
  return resolveAccreditedAutonomy({ manifests: { maxAutonomy: async () => manifest }, policies, accreditations }, AGENT, 'c-1');
}

describe('efektywna autonomia agenta = min(manifest, polityka)', () => {
  it.each([[2, 3, 2], [3, 1, 1], [4, 4, 4], [1, 4, 1]])('manifest %i, polityka %i => %i', async (m, p, expected) => {
    const r = await level(m, p);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.decision.level).toBe(expected);
  });

  it('bez akredytacji: AGENT_NOT_ACCREDITED niezaleznie od poziomow', async () => {
    const r = await level(4, 4, false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('AGENT_NOT_ACCREDITED');
  });
});
