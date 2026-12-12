import { ACTION_CATEGORIES, APPROVAL_MODES, ApprovalPolicyInputSchema, APPROVAL_PRESETS, categoryOfIntent, strictestMode, type ApprovalMode, type ApprovalPolicy } from '@acos/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pickPolicy, resolveApprovalMode, type ApprovalFacts } from '../../src/policy/approval-policy.js';
import { FLOOR_IDS, evaluateHardFloors } from '../../src/policy/hard-floors.js';

const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '22222222-2222-4222-8222-222222222222';
let n = 0;
function pol(over: Partial<ApprovalPolicy>): ApprovalPolicy {
  n += 1;
  return {
    id: `p${n}`, version: 1, set_by: 'admin', reason: 'x', set_at: '2026-12-10T00:00:00Z',
    scope: 'instance', category: null, agent_id: null, department: null, amount_from_minor: null,
    condition: {}, mode: 'auto', notify_channel: null, undo_window_sec: 0, enabled: true, ...over,
  };
}
const calm = { killSwitchEngaged: false, untrustedExecParam: false, consentRecorded: true, recipientBlocked: false, limitExceeded: false, incidentDegraded: false };
const facts = (over: Partial<ApprovalFacts> = {}): ApprovalFacts => ({ agentId: A1, category: 'email_internal', ...over });
const run = (policies: ApprovalPolicy[], f: ApprovalFacts, fallback: ApprovalMode = 'require_approval', floors = calm) =>
  resolveApprovalMode({ facts: f, policies, fallback, floors });

describe('kategorie i kontrakty', () => {
  it('mapuje typy intencji, nieznany = uncategorized', () => {
    expect(categoryOfIntent('intent.payment.prepare')).toBe('payment');
    expect(categoryOfIntent('intent.email.draft_reply')).toBe('email_external');
    expect(categoryOfIntent('intent.cos.nowego')).toBe('uncategorized');
  });
  it('schemat strict odrzuca nieznane pola i niespójny scope', () => {
    expect(ApprovalPolicyInputSchema.safeParse({ scope: 'instance', mode: 'auto', x: 1 }).success).toBe(false);
    expect(ApprovalPolicyInputSchema.safeParse({ scope: 'category', mode: 'auto' }).success).toBe(false);
    expect(ApprovalPolicyInputSchema.safeParse({ scope: 'agent', mode: 'auto', agent_id: A1 }).success).toBe(true);
    expect(ApprovalPolicyInputSchema.safeParse({ scope: 'category', category: 'email_internal', amount_from_minor: 5, mode: 'auto' }).success).toBe(false);
    expect(ApprovalPolicyInputSchema.safeParse({ scope: 'instance', mode: 'auto', notify_channel: 'mail' }).success).toBe(false);
  });
  it('presety: data_deletion zawsze require_approval, payment i tax_filing nigdy auto w Pełnej swobodzie', () => {
    for (const p of Object.values(APPROVAL_PRESETS)) expect(p.modes.data_deletion).toBe('require_approval');
    expect(APPROVAL_PRESETS.full_freedom.modes.payment).toBe('require_approval');
    expect(APPROVAL_PRESETS.full_freedom.modes.tax_filing).toBe('require_approval');
    expect(APPROVAL_PRESETS.cautious.modes.email_internal).toBe('require_approval');
  });
});

describe('specyficzność wyboru', () => {
  it('agent_category > category > agent > instance', () => {
    const ps = [
      pol({ scope: 'instance', mode: 'require_approval' }),
      pol({ scope: 'agent', agent_id: A1, mode: 'auto_notify' }),
      pol({ scope: 'category', category: 'email_internal', mode: 'require_approval' }),
      pol({ scope: 'agent_category', agent_id: A1, category: 'email_internal', mode: 'auto' }),
    ];
    expect(run(ps, facts()).mode).toBe('auto');
    expect(run(ps, facts({ agentId: A2 })).mode).toBe('require_approval');
    expect(run(ps.slice(0, 2), facts()).mode).toBe('auto_notify');
  });
  it('wyłączony wiersz jest pomijany, brak wiersza = fallback', () => {
    expect(run([pol({ mode: 'auto', enabled: false })], facts(), 'require_approval').mode).toBe('require_approval');
    expect(run([], facts(), 'auto').mode).toBe('auto');
  });
  it('próg kwotowy: wyższy próg nie większy niż kwota wygrywa', () => {
    const ps = [
      pol({ scope: 'category', category: 'payment', mode: 'auto' }),
      pol({ scope: 'category', category: 'payment', amount_from_minor: 100_000, mode: 'require_approval' }),
    ];
    const f = (a: bigint) => facts({ category: 'payment', amountMinor: a });
    expect(run(ps, f(99_999n)).mode).toBe('auto');
    expect(run(ps, f(100_000n)).mode).toBe('require_approval');
    expect(pickPolicy(ps, f(5n))?.amount_from_minor).toBeNull();
  });
  it('warunki: nowy kontrahent i klasa odbiorcy', () => {
    const ps = [
      pol({ scope: 'category', category: 'payment', mode: 'auto' }),
      pol({ scope: 'category', category: 'payment', condition: { new_counterparty: true }, mode: 'require_approval' }),
      pol({ scope: 'category', category: 'email_external', mode: 'auto' }),
      pol({ scope: 'category', category: 'email_external', condition: { recipient_class: 'lead' }, mode: 'auto_notify' }),
    ];
    expect(run(ps, facts({ category: 'payment', amountMinor: 1n, newCounterparty: true })).mode).toBe('require_approval');
    expect(run(ps, facts({ category: 'payment', amountMinor: 1n })).mode).toBe('auto');
    expect(run(ps, facts({ category: 'email_external', recipientClass: 'lead' })).mode).toBe('auto_notify');
  });
});

describe('podłogi twarde', () => {
  const allAuto = [pol({ mode: 'auto' })];
  it('data_deletion zawsze require_approval, nawet gdy polityka auto i zgoda złożona', () => {
    const r = run([pol({ scope: 'category', category: 'data_deletion', mode: 'auto' }), ...allAuto], facts({ category: 'data_deletion' }));
    expect(r.mode).toBe('require_approval');
    expect(r.floors.map((f) => f.id)).toContain(FLOOR_IDS.dataDeletion);
  });
  it('payment i tax_filing auto tylko po zgodzie', () => {
    for (const category of ['payment', 'tax_filing'] as const) {
      expect(run(allAuto, facts({ category }), 'auto', { ...calm, consentRecorded: false }).mode).toBe('require_approval');
      expect(run(allAuto, facts({ category }), 'auto', { ...calm, consentRecorded: true }).mode).toBe('auto');
    }
  });
  it('kill switch, kwarantanna, zgody, limit i incydent wymuszają człowieka mimo auto', () => {
    for (const k of ['killSwitchEngaged', 'untrustedExecParam', 'recipientBlocked', 'limitExceeded', 'incidentDegraded'] as const) {
      expect(run(allAuto, facts(), 'auto', { ...calm, [k]: true }).mode).toBe('require_approval');
    }
  });
  it('uncategorized to fail closed', () => {
    expect(run(allAuto, facts({ category: 'uncategorized' })).mode).toBe('require_approval');
  });
  it('własność: wynik nigdy nie jest luźniejszy niż najsurowsza podłoga ani niż polityka', () => {
    const modeArb = fc.constantFrom(...APPROVAL_MODES);
    fc.assert(
      fc.property(
        modeArb, modeArb, fc.constantFrom(...ACTION_CATEGORIES, 'uncategorized' as const),
        fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean(),
        (pm, fb, category, ks, ut, cons, rb, le, inc) => {
          const floors = { killSwitchEngaged: ks, untrustedExecParam: ut, consentRecorded: cons, recipientBlocked: rb, limitExceeded: le, incidentDegraded: inc };
          const r = run([pol({ mode: pm })], facts({ category }), fb, floors);
          const fl = evaluateHardFloors({ ...floors, category });
          expect(r.mode).toBe(strictestMode(pm, ...fl.map((x) => x.mode)));
          if (fl.length > 0) expect(r.mode).toBe('require_approval');
        },
      ),
    );
  });
  it('własność: brak polityki na instancji zmigrowanej nigdy nie daje auto', () => {
    for (const category of ACTION_CATEGORIES) expect(run([], facts({ category }), 'require_approval').mode).toBe('require_approval');
  });
});
