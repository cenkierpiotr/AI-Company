import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { MODULE_FLAGS, isFlagOn, isModuleEnabled } from '../src/module-flags.js';

const ROOT = resolve(__dirname, '../../..');

describe('rejestr flag modułów', () => {
  it('flaga oficjalna i aliasy włączają moduł tylko przy =1', () => {
    expect(isModuleEnabled({}, 'crm')).toBe(false);
    expect(isModuleEnabled({ CRM_ENABLED: '1' }, 'crm')).toBe(true);
    expect(isModuleEnabled({ CRM_ENABLED: 'true' }, 'crm')).toBe(false);
    for (const m of MODULE_FLAGS) for (const n of [m.flag, ...m.aliases]) expect(isFlagOn({ [n]: '1' }, m.flag, ...m.aliases)).toBe(true);
    expect(isModuleEnabled({ AUDIT_ENABLED: '1' }, 'internal-audit')).toBe(true);
    expect(isModuleEnabled({ INTERNAL_AUDIT_ENABLED: '1' }, 'internal-audit')).toBe(true);
    expect(isModuleEnabled({}, 'nie-ma')).toBe(false);
  });
  it('flagi i aliasy są unikalne', () => {
    const all = MODULE_FLAGS.flatMap((m) => [m.flag, ...m.aliases]);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('agenci i procesy W2 (crm, industry)', () => {
  const allowed = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
  for (const [agentFile, procFile, intent] of [
    ['agents/crm/crm-hygiene-agent.yaml', 'processes/crm-data-hygiene.yaml', 'intent.crm.apply_cleanup'],
    ['agents/industry/industry-advisor.yaml', 'processes/industry-apply.yaml', 'intent.industry.apply'],
  ] as const) {
    it(`${procFile}: jeden approval, agent autonomia 1 z allowlisty`, () => {
      const a = parse(readFileSync(resolve(ROOT, agentFile), 'utf8')) as { name: string; max_autonomy: number; tools: string[] };
      const p = parse(readFileSync(resolve(ROOT, procFile), 'utf8')) as { steps: { kind: string; agent?: string; intent_type?: string }[] };
      expect(a.max_autonomy).toBe(1);
      expect(a.tools.every((t) => allowed.has(t))).toBe(true);
      expect(p.steps.filter((s) => s.kind === 'approval')).toEqual([expect.objectContaining({ intent_type: intent })]);
      expect(p.steps.find((s) => s.agent)?.agent).toBe(a.name);
    });
  }
});
