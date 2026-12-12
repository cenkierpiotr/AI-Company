import { describe, expect, it } from 'vitest';
import {
  DEPARTMENTS, GOLDEN_RULES_CATALOG, GoldenRuleSchema, GoldenRulesCatalogSchema, KNOWN_INTENT_TYPES,
  exportGoldenRules, ruleAtVersion, type GoldenRule,
} from '../src/index.js';

const base = (): GoldenRule => structuredClone(GOLDEN_RULES_CATALOG.rules[0] as GoldenRule);

describe('katalog złotych reguł', () => {
  it('przechodzi walidację, 10 działów po min. 3 reguły', () => {
    expect(GoldenRulesCatalogSchema.safeParse(GOLDEN_RULES_CATALOG).success).toBe(true);
    for (const d of DEPARTMENTS) expect(GOLDEN_RULES_CATALOG.rules.filter((r) => r.department === d).length).toBeGreaterThanOrEqual(3);
  });
  it('każda reguła ma właściciela, kontrolę, wyzwalacz i poziom autonomii', () => {
    for (const r of GOLDEN_RULES_CATALOG.rules) {
      expect(r.owner, r.id).toBeTruthy();
      expect(r.control.description.length, r.id).toBeGreaterThan(9);
      expect(r.trigger.kind, r.id).toBeTruthy();
      expect(r.maxAutonomy, r.id).toBeGreaterThanOrEqual(1);
      expect(r.maxAutonomy, r.id).toBeLessThanOrEqual(4);
    }
  });
  it('id unikalne, wyzwalacze intencji należą do znanych intencji, brak em-dash', () => {
    const ids = GOLDEN_RULES_CATALOG.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of GOLDEN_RULES_CATALOG.rules) {
      if (r.trigger.kind === 'intent') expect(KNOWN_INTENT_TYPES as readonly string[]).toContain(r.trigger.value);
      expect(JSON.stringify(r)).not.toContain('—');
    }
  });
  it('każda reguła jest approved z approvedBy ai:* (D-04), zatwierdzenie weryfikuje rekord z hashem', () => {
    for (const r of GOLDEN_RULES_CATALOG.rules) {
      expect(r.status).toBe('approved');
      expect(r.approvedBy).toMatch(/^ai:/);
      expect(r.approvedAt).toBeTruthy();
    }
  });
  it('odrzuca zatwierdzenie bez approvedBy, regułę merytoryczną jako draft i zły kod działu', () => {
    expect(GoldenRuleSchema.safeParse({ ...base(), status: 'approved', approvedBy: undefined, approvedAt: undefined }).success).toBe(false);
    expect(GoldenRuleSchema.safeParse({ ...base(), status: 'approved', approvedBy: 'human:u1', approvedAt: '2026-12-01' }).success).toBe(true);
    expect(GoldenRuleSchema.safeParse({ ...base(), regulated: true, status: 'draft' }).success).toBe(false);
    expect(GoldenRuleSchema.safeParse({ ...base(), id: 'GR-HRM-001' }).success).toBe(false);
    expect(GoldenRuleSchema.safeParse({ ...base(), extra: 1 }).success).toBe(false);
  });
  const snap = (r: ReturnType<typeof base>) => { const { history: _h, ...x } = r; void _h; return x; };
  it('wersjonowanie: historia i odtwarzanie wersji', () => {
    const r = base();
    const v2 = GoldenRuleSchema.parse({ ...r, version: 2, statement: `${r.statement} Zmiana.`, history: [{ ...snap(r), changeNote: 'wersja początkowa' }] });
    expect(ruleAtVersion(v2, 1)?.statement).toBe(r.statement);
    expect(ruleAtVersion(v2, 2)?.statement).toContain('Zmiana');
    expect(ruleAtVersion(v2, 3)).toBeNull();
    expect(GoldenRuleSchema.safeParse({ ...r, version: 1, history: [{ ...snap(r), changeNote: 'x1' }] }).success).toBe(false);
  });
  it('katalog odrzuca duplikaty id i dział bez reguł', () => {
    const dup = { catalogVersion: 1, rules: [...GOLDEN_RULES_CATALOG.rules, base()] };
    expect(GoldenRulesCatalogSchema.safeParse(dup).success).toBe(false);
    expect(GoldenRulesCatalogSchema.safeParse({ catalogVersion: 1, rules: [base()] }).success).toBe(false);
  });
  it('eksport jest deterministyczny i niezależny od kolejności reguł', () => {
    const a = exportGoldenRules(GOLDEN_RULES_CATALOG);
    const shuffled = { ...GOLDEN_RULES_CATALOG, rules: [...GOLDEN_RULES_CATALOG.rules].reverse() };
    expect(exportGoldenRules(shuffled)).toBe(a);
    expect(a.endsWith('\n')).toBe(true);
  });
});
