import { describe, expect, it } from 'vitest';
import {
  GOLDEN_RULES_APPROVALS, GOLDEN_RULES_CATALOG, GoldenRulesApprovalSchema, isApprovalHonored, ruleContentHash,
  rulesSetHash, sha256Hex, verifyGoldenRulesApproval, type GoldenRule,
} from '../src/index.js';

const rules = (): GoldenRule[] => structuredClone(GOLDEN_RULES_CATALOG.rules) as GoldenRule[];
const approval = GOLDEN_RULES_APPROVALS[0]!;

describe('sha256', () => {
  it('zgodny z wektorami testowymi', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
});

describe('zatwierdzenie zestawu złotych reguł (D-04)', () => {
  it('rekord ma podmiot, datę, hash, zakres i zastrzeżenie', () => {
    expect(GoldenRulesApprovalSchema.safeParse(approval).success).toBe(true);
    expect(approval.approver).toBe('claude-sonnet-5-5');
    expect(approval.approvedAt).toBe('2026-12-02');
    expect(approval.disclaimer).toContain('nie jest doradztwem prawnym ani księgowym');
    expect(approval.reviewCadence).toBe('quarterly');
    expect(approval.scope.ruleIds).toHaveLength(GOLDEN_RULES_CATALOG.rules.length);
    expect(approval.scope.departments).toHaveLength(10);
  });
  it('katalog zgodny z rekordem (hash zestawu)', () => {
    expect(rulesSetHash(GOLDEN_RULES_CATALOG.rules)).toBe(approval.rulesHash);
    expect(verifyGoldenRulesApproval(GOLDEN_RULES_CATALOG.rules, approval)).toEqual({ ok: true, issues: [] });
  });
  it('zmiana treści reguły bez nowego zatwierdzenia jest wykrywana', () => {
    const r = rules();
    r[0]!.statement += ' Dodatkowy warunek.';
    const v = verifyGoldenRulesApproval(r, approval);
    expect(v.ok).toBe(false);
    expect(v.issues.join(' ')).toContain(r[0]!.id);
    expect(isApprovalHonored(r[0]!, GOLDEN_RULES_APPROVALS)).toBe(false);
    expect(isApprovalHonored(r[1]!, GOLDEN_RULES_APPROVALS)).toBe(true);
  });
  it('dodanie i usunięcie reguły zmienia hash zestawu', () => {
    const r = rules();
    expect(rulesSetHash(r.slice(1))).not.toBe(approval.rulesHash);
    expect(verifyGoldenRulesApproval(r.slice(1), approval).ok).toBe(false);
    const extra = { ...r[0]!, id: 'GR-FIN-099' } as GoldenRule;
    expect(verifyGoldenRulesApproval([...r, extra], approval).ok).toBe(false);
  });
  it('zmiana severity, autonomii lub playbooka zmienia hash reguły; status i termin przeglądu nie', () => {
    const base = rules()[0]!;
    const h = ruleContentHash(base);
    expect(ruleContentHash({ ...base, severity: 'low' })).not.toBe(h);
    expect(ruleContentHash({ ...base, maxAutonomy: 4 })).not.toBe(h);
    expect(ruleContentHash({ ...base, playbook: ['Inny krok pierwszy.', 'Inny krok drugi.'] })).not.toBe(h);
    expect(ruleContentHash({ ...base, reviewDueAt: '2027-06-01' })).toBe(h);
  });
  it('wszystkie reguły katalogu są approved przez ai:claude-sonnet-5-5 i honorowane', () => {
    for (const r of GOLDEN_RULES_CATALOG.rules) {
      expect(r.status).toBe('approved');
      expect(r.approvedBy).toBe('ai:claude-sonnet-5-5');
      expect(isApprovalHonored(r, GOLDEN_RULES_APPROVALS), r.id).toBe(true);
      expect(isApprovalHonored(r, []), r.id).toBe(false);
    }
  });
  it('brak em-dash w rekordzie', () => {
    expect(JSON.stringify(approval)).not.toContain('—');
  });
});
