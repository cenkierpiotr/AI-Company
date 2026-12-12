import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';
import { degradeAutonomy } from '../../src/policy/degrade.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakePolicies } from './policy-fakes.js';

const AGENT = '22222222-2222-4222-8222-222222222222';

function setup() {
  const policies = new FakePolicies();
  const audit = new FakeAuditSink();
  return { policies, audit, deps: { reader: policies, degrader: policies, audit } };
}
const req = (over: Record<string, unknown> = {}) => ({
  scope: 'agent' as const, targetId: AGENT, toLevel: 1, trigger: 'incident', incidentId: 'inc-7',
  reason: 'przekroczony próg odrzuceń', ...over,
});

describe('degradeAutonomy (tylko w dół)', () => {
  it('obniża L3 do L1 po incydencie i zapisuje audyt systemowy', async () => {
    const { deps, policies, audit } = setup();
    policies.seed('agent', AGENT, 4, 3);
    const r = await degradeAutonomy(deps, req());
    expect(r).toEqual({ changed: true, from: 3, to: 1 });
    expect((await policies.get('agent', AGENT))?.effectiveAutonomy).toBe(1);
    expect(audit.entries[0]).toMatchObject({
      actor: { kind: 'system' },
      action: 'policy.autonomy.degraded',
      meta: { scope: 'agent', target_id: AGENT, from_state: 'L3', to_state: 'L1', trigger: 'incident', result: 'applied' },
    });
    expect(() => validateMeta(audit.entries[0]?.meta)).not.toThrow();
  });

  it.each([3, 4])('próba "degradacji" do L%i z L3 jest nieskuteczna (nigdy w górę)', async (to) => {
    const { deps, policies } = setup();
    policies.seed('agent', AGENT, 4, 3);
    const r = await degradeAutonomy(deps, req({ toLevel: to }));
    expect(r.changed).toBe(false);
    expect((await policies.get('agent', AGENT))?.effectiveAutonomy).toBe(3);
    expect(policies.lowers).toBe(0);
  });

  it('brak wiersza polityki = noop (domyślnie już L1)', async () => {
    const { deps, audit } = setup();
    const r = await degradeAutonomy(deps, req());
    expect(r.changed).toBe(false);
    expect(audit.entries[0]?.meta?.['result']).toBe('noop');
  });

  it('niepoprawny poziom docelowy rzuca błąd', async () => {
    const { deps } = setup();
    await expect(degradeAutonomy(deps, req({ toLevel: 0 }))).rejects.toThrow(/1-4/);
  });

  it('nie zmienia max_autonomy', async () => {
    const { deps, policies } = setup();
    policies.seed('agent', AGENT, 4, 4);
    await degradeAutonomy(deps, req({ toLevel: 2 }));
    expect((await policies.get('agent', AGENT))?.maxAutonomy).toBe(4);
  });
});
