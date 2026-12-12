import { describe, expect, it } from 'vitest';
import { parseSkillManifest } from '@acos/contracts';
import { toolAccessFromManifests, FORBIDDEN_TOOL_NAMES } from '../../src/mcp/index.js';

// M2-T10: kontrakt karty stanowiskowej i brak surowego SQL (jak w M0-T17).

const base = {
  api_version: 'v1alpha1',
  name: 'invoice-triage',
  version: '1.0.0',
  max_autonomy: 2,
  role: 'Klasyfikacja faktur',
  max_taint: 'internal',
  risk_class: 'medium',
  legal_basis: 'art. 6 ust. 1 lit. b RODO',
  owner: 'jan.kowalski',
};

describe('toolAccessFromManifests', () => {
  it('suma narzędzi, zasobów i promptów ze wszystkich skilli agenta', () => {
    const a = parseSkillManifest({ ...base, tools: ['query_domain'], mcp_prompts: ['p1'] });
    const b = parseSkillManifest({ ...base, name: 'inne', tools: ['vector_search'], mcp_resources: ['acos://x'] });
    const acc = toolAccessFromManifests([a, b]);
    expect([...acc.tools].sort()).toEqual(['query_domain', 'vector_search']);
    expect([...acc.resources]).toEqual(['acos://x']);
    expect([...acc.prompts]).toEqual(['p1']);
  });

  it('manifest bez pól tools daje pusty dostęp', () => {
    expect(toolAccessFromManifests([parseSkillManifest(base)]).tools.size).toBe(0);
  });

  it('nigdy nie przyznaje zakazanych narzędzi, nawet jeśli karta je wymienia', () => {
    const m = parseSkillManifest({ ...base, tools: ['execute_safe_sql', 'query_domain'] });
    const acc = toolAccessFromManifests([m]);
    for (const bad of FORBIDDEN_TOOL_NAMES) expect(acc.tools.has(bad)).toBe(false);
    expect(acc.tools.has('query_domain')).toBe(true);
  });
});
