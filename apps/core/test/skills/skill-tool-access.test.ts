import { parseSkillManifest, type SkillManifest } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { InMemorySkillRegistryStore, SkillRegistry, type SkillPackage } from '../../src/skills/registry.js';

// M2-G1: adapter ToolAccessSource w SkillRegistry. Dostęp = suma manifestów aktywnych skilli z kartą agenta.

const NOW = new Date('2026-12-01T10:00:00Z');

function manifest(over: Partial<Record<string, unknown>> = {}): SkillManifest {
  return parseSkillManifest({
    api_version: 'v1alpha1',
    name: 'invoice-triage',
    version: '1.0.0',
    max_autonomy: 2,
    role: 'Klasyfikacja faktur kosztowych',
    max_taint: 'internal',
    risk_class: 'medium',
    legal_basis: 'art. 6 ust. 1 lit. b RODO',
    owner: 'jan.kowalski',
    ...over,
  });
}
const pkg = (m: SkillManifest): SkillPackage => ({ manifest: m, content: `treść ${m.name}`, hasEvalTests: true, testsRef: 'ci' });

async function rig() {
  const store = new InMemorySkillRegistryStore();
  const clock = new FakeClock(NOW);
  const registry = new SkillRegistry(store, { clock, majorMigrationConsent: async () => true });
  const add = async (m: SkillManifest, status: 'active' | 'retired' | 'draft' = 'active') => {
    const res = await registry.install(pkg(m), null);
    if (!res.ok) throw new Error('instalacja powinna przejść');
    await store.updateSkillStatus(res.skill.id, status);
    return res.skill.id;
  };
  return { store, clock, registry, add };
}

describe('SkillRegistry.access (ToolAccessSource)', () => {
  it('agent bez skilli nie ma dostępu do niczego (fail closed)', async () => {
    const r = await rig();
    const a = await r.registry.access('agent-x');
    expect([a.tools.size, a.resources.size, a.prompts.size]).toEqual([0, 0, 0]);
  });

  it('suma tools/resources/prompts z manifestów aktywnych skilli agenta, bez zakazanych', async () => {
    const r = await rig();
    const s1 = await r.add(manifest({ name: 'skill-a', tools: ['query_domain', 'execute_safe_sql'], mcp_resources: ['acos://policy/faktury'] }));
    const s2 = await r.add(manifest({ name: 'skill-b', tools: ['record_kpi_metric'], mcp_prompts: ['ocena-cv'] }));
    r.store.agentSkills.set('agent-1', [s1, s2]);
    const a = await r.registry.access('agent-1');
    expect([...a.tools].sort()).toEqual(['query_domain', 'record_kpi_metric']);
    expect([...a.resources]).toEqual(['acos://policy/faktury']);
    expect([...a.prompts]).toEqual(['ocena-cv']);
  });

  it('skille retired/draft i z wygasłym review_by nie dają dostępu', async () => {
    const r = await rig();
    const ret = await r.add(manifest({ name: 'old', tools: ['query_domain'] }), 'retired');
    const dr = await r.add(manifest({ name: 'dr', tools: ['record_kpi_metric'] }), 'draft');
    const act = await r.add(manifest({ name: 'act', tools: ['query_domain'] }));
    r.store.agentSkills.set('agent-1', [ret, dr]);
    expect((await r.registry.access('agent-1')).tools.size).toBe(0);
    r.store.agentSkills.set('agent-1', [act]);
    expect([...(await r.registry.access('agent-1')).tools]).toEqual(['query_domain']);
    const v = await r.store.latestVersion(act);
    r.clock.set(new Date(v!.reviewBy.getTime() + 1000));
    expect((await r.registry.access('agent-1')).tools.size).toBe(0);
  });
});
