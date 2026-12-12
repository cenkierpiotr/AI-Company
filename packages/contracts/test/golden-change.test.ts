import { describe, expect, it } from 'vitest';
import { GOLDEN_RULES_CATALOG } from '../src/golden-rules-catalog.js';
import { GoldenRuleSchema, type GoldenRule } from '../src/golden-rules.js';
import {
  GoldenChangeProposalInputSchema,
  applyApprovedChange,
  checkChangeDecision,
  type GoldenChangeProposal,
} from '../src/golden-change.js';

const base = GoldenRuleSchema.parse({ ...GOLDEN_RULES_CATALOG.rules[0], history: [] }) as GoldenRule;
const regRaw = GOLDEN_RULES_CATALOG.rules.find((r) => r.regulated)!;
const reg = GoldenRuleSchema.parse({ ...regRaw, history: [] }) as GoldenRule;

const proposal = (over: Partial<GoldenChangeProposal> = {}): GoldenChangeProposal => ({
  id: '11111111-1111-4111-8111-111111111111',
  ruleId: base.id,
  baseVersion: base.version,
  proposedBy: 'agent:a1',
  patch: { maxAutonomy: 1 },
  reason: 'Zaostrzenie pulapu po incydencie',
  status: 'pending',
  createdAt: '2026-12-01',
  ...over,
});

const human = (role: 'approver' | 'compliance' | 'viewer' | 'admin', id = 'u2') => ({ kind: 'human' as const, id, role });

describe('GoldenChangeProposalInputSchema', () => {
  it('odrzuca zmiane statusu i zatwierdzenia w patchu (brak samozatwierdzenia)', () => {
    for (const patch of [{ status: 'approved' }, { approvedBy: 'human:x' }, { version: 9 }, { history: [] }, { id: 'GR-FIN-009' }, { reviewDueAt: '2030-01-01' }]) {
      const r = GoldenChangeProposalInputSchema.safeParse({ ruleId: base.id, baseVersion: 1, patch, reason: 'powod zmiany' });
      expect(r.success).toBe(false);
    }
  });
  it('odrzuca pusty patch i akceptuje poprawny', () => {
    expect(GoldenChangeProposalInputSchema.safeParse({ ruleId: base.id, baseVersion: 1, patch: {}, reason: 'powod zmiany' }).success).toBe(false);
    expect(GoldenChangeProposalInputSchema.safeParse({ ruleId: base.id, baseVersion: 1, patch: { maxAutonomy: 2 }, reason: 'powod zmiany' }).success).toBe(true);
  });
});

describe('checkChangeDecision', () => {
  it('agent nigdy nie decyduje', () => {
    expect(checkChangeDecision({ proposal: proposal(), rule: base, decider: { kind: 'agent', id: 'a2', role: 'approver' } })).toMatchObject({ ok: false, reason: 'not_human' });
  });
  it('autor nie zatwierdza wlasnej propozycji', () => {
    const p = proposal({ proposedBy: 'human:u1' });
    expect(checkChangeDecision({ proposal: p, rule: base, decider: human('approver', 'u1') })).toMatchObject({ ok: false, reason: 'self_approval' });
  });
  it('viewer odrzucony, approver i compliance dozwolone dla reguly zwyklej', () => {
    expect(checkChangeDecision({ proposal: proposal(), rule: base, decider: human('viewer') })).toMatchObject({ ok: false, reason: 'role' });
    expect(checkChangeDecision({ proposal: proposal(), rule: base, decider: human('approver') }).ok).toBe(true);
    expect(checkChangeDecision({ proposal: proposal(), rule: base, decider: human('compliance') }).ok).toBe(true);
  });
  it('regula regulowana wymaga compliance', () => {
    const p = proposal({ ruleId: reg.id, baseVersion: reg.version });
    expect(checkChangeDecision({ proposal: p, rule: reg, decider: human('approver') })).toMatchObject({ ok: false, reason: 'compliance_required' });
    expect(checkChangeDecision({ proposal: p, rule: reg, decider: human('compliance') }).ok).toBe(true);
  });
  it('przestarzala wersja bazowa i zamknieta propozycja', () => {
    expect(checkChangeDecision({ proposal: proposal({ baseVersion: 7 }), rule: base, decider: human('approver') })).toMatchObject({ ok: false, reason: 'stale_base' });
    expect(checkChangeDecision({ proposal: proposal({ status: 'rejected' }), rule: base, decider: human('approver') })).toMatchObject({ ok: false, reason: 'not_pending' });
  });
});

describe('applyApprovedChange', () => {
  const decider = human('approver');
  it('tworzy nowa wersje z historia, zatwierdzeniem i terminem przegladu', () => {
    const next = applyApprovedChange({ rule: base, proposal: proposal(), decider, reviewDueAt: '2027-06-01', today: '2026-12-01' });
    expect(next.version).toBe(base.version + 1);
    expect(next.status).toBe('approved');
    expect(next.approvedBy).toBe('human:u2');
    expect(next.approvedAt).toBe('2026-12-01');
    expect(next.reviewDueAt).toBe('2027-06-01');
    expect(next.maxAutonomy).toBe(1);
    expect(next.history.at(-1)).toMatchObject({ version: base.version, changeNote: expect.stringContaining('Zaostrzenie') });
    expect(GoldenRuleSchema.safeParse(next).success).toBe(true);
  });
  it('wymaga terminu przegladu w przyszlosci i nie dalej niz 400 dni', () => {
    expect(() => applyApprovedChange({ rule: base, proposal: proposal(), decider, reviewDueAt: '2026-12-01', today: '2026-12-01' })).toThrow(/termin/i);
    expect(() => applyApprovedChange({ rule: base, proposal: proposal(), decider, reviewDueAt: '2029-01-01', today: '2026-12-01' })).toThrow(/termin/i);
  });
  it('rzuca gdy decyzja nie przechodzi kontroli', () => {
    expect(() => applyApprovedChange({ rule: base, proposal: proposal({ proposedBy: 'human:u2' }), decider, reviewDueAt: '2027-06-01', today: '2026-12-01' })).toThrow(/self_approval/);
  });
});
