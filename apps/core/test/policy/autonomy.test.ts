import { describe, expect, it } from 'vitest';
import { computeEffectiveAutonomy, resolveAutonomy, type ManifestSource } from '../../src/policy/autonomy.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakePolicies } from './policy-fakes.js';

const levels = [1, 2, 3, 4];
const grid = levels.flatMap((m) => levels.map((p) => [m, p] as const));

describe('computeEffectiveAutonomy (tabela 4x4)', () => {
  it.each(grid)('manifest L%i x polityka instancji L%i = min', (m, p) => {
    const r = computeEffectiveAutonomy({ manifestMax: m, instanceLevel: p, agentLevel: null, killSwitchEngaged: false });
    expect(r.level).toBe(Math.min(m, p));
    expect(r.reason).toBe('computed');
  });

  it.each(grid)('manifest L%i x polityka agenta L%i = min (instancja L4)', (m, a) => {
    const r = computeEffectiveAutonomy({ manifestMax: m, instanceLevel: 4, agentLevel: a, killSwitchEngaged: false });
    expect(r.level).toBe(Math.min(m, a));
  });

  it('kill-switch wymusza L1 niezależnie od reszty', () => {
    const r = computeEffectiveAutonomy({ manifestMax: 4, instanceLevel: 4, agentLevel: 4, killSwitchEngaged: true });
    expect(r).toEqual({ level: 1, reason: 'kill_switch' });
  });

  it('brak manifestu = L1', () => {
    const r = computeEffectiveAutonomy({ manifestMax: null, instanceLevel: 4, agentLevel: 4, killSwitchEngaged: false });
    expect(r).toEqual({ level: 1, reason: 'no_manifest' });
  });

  it.each([0, 5, 1.5, Number.NaN])('niepoprawny poziom %s jest błędem (fail closed)', (bad) => {
    expect(() => computeEffectiveAutonomy({ manifestMax: bad, instanceLevel: 1, agentLevel: null, killSwitchEngaged: false })).toThrow(/1-4/);
    expect(() => computeEffectiveAutonomy({ manifestMax: 2, instanceLevel: bad, agentLevel: null, killSwitchEngaged: false })).toThrow(/1-4/);
  });
});

describe('resolveAutonomy (ManifestSource + polityki + kill-switch)', () => {
  const manifests = (map: Record<string, number>): ManifestSource => ({
    maxAutonomy: async (id) => map[id] ?? null,
  });

  it('domyślnie L1 bez wierszy polityki, nawet przy manifeście L4', async () => {
    const p = new FakePolicies();
    const r = await resolveAutonomy({ manifests: manifests({ a1: 4 }), policies: p }, 'a1');
    expect(r.level).toBe(1);
  });

  it('łączy instancję, agenta i manifest', async () => {
    const p = new FakePolicies();
    p.seed('instance', null, 4, 3);
    p.seed('agent', 'a1', 4, 2);
    expect((await resolveAutonomy({ manifests: manifests({ a1: 4 }), policies: p }, 'a1')).level).toBe(2);
    expect((await resolveAutonomy({ manifests: manifests({ a2: 4 }), policies: p }, 'a2')).level).toBe(3);
    expect((await resolveAutonomy({ manifests: manifests({ a2: 2 }), policies: p }, 'a2')).level).toBe(2);
  });

  it('nieznany agent (brak manifestu) = L1', async () => {
    const p = new FakePolicies();
    p.seed('instance', null, 4, 4);
    const r = await resolveAutonomy({ manifests: manifests({}), policies: p }, 'ghost');
    expect(r).toEqual({ level: 1, reason: 'no_manifest' });
  });

  it('aktywny kill-switch agenta obniża do L1', async () => {
    const p = new FakePolicies();
    p.seed('instance', null, 4, 4);
    const ks = new KillSwitchService(new InMemoryKillSwitchStore(), new FakeAuditSink());
    await ks.engage({ scope: 'agent', targetId: 'a1' }, { kind: 'human', id: 'u1' }, 'incydent');
    const r = await resolveAutonomy({ manifests: manifests({ a1: 4 }), policies: p, killSwitch: ks }, 'a1');
    expect(r).toEqual({ level: 1, reason: 'kill_switch' });
    const other = await resolveAutonomy({ manifests: manifests({ a2: 4 }), policies: p, killSwitch: ks }, 'a2');
    expect(other.level).toBe(4);
  });
});
