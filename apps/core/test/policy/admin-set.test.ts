import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { denyAllGate, setPolicy, type PromotionGate } from '../../src/policy/admin-set.js';
import { FakePolicies } from './policy-fakes.js';

const ADMIN = { id: '11111111-1111-4111-8111-111111111111', role: 'admin' as const };
const AGENT = '22222222-2222-4222-8222-222222222222';
const green: PromotionGate = { isGreen: async () => true };

function setup(gate: PromotionGate = denyAllGate) {
  const policies = new FakePolicies();
  const audit = new FakeAuditSink();
  return { policies, audit, deps: { reader: policies, writer: policies, gate, audit } };
}
const req = (over: Record<string, unknown> = {}) => ({
  actor: ADMIN, scope: 'agent' as const, targetId: AGENT, effectiveAutonomy: 2, maxAutonomy: 4,
  reason: 'pilotaż po przeglądzie', correlationId: 'c-1', ...over,
});

describe('setPolicy', () => {
  it('admin podnosi L1 do L2 bez bramki CI i zapisuje wiersz oraz audyt', async () => {
    const { deps, policies, audit } = setup();
    const r = await setPolicy(deps, req());
    expect(r.ok).toBe(true);
    expect((await policies.get('agent', AGENT))?.effectiveAutonomy).toBe(2);
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({
      actor: { kind: 'human', id: ADMIN.id },
      action: 'policy.autonomy.set',
      meta: { scope: 'agent', target_id: AGENT, to_state: 'L2', result: 'applied' },
    });
  });

  it('meta audytu przechodzi validateMeta i nie zawiera powodu (tylko payload)', async () => {
    const { deps, audit } = setup();
    await setPolicy(deps, req({ reason: 'wolny tekst z danymi' }));
    for (const e of audit.entries) {
      expect(() => validateMeta(e.meta)).not.toThrow();
      expect(JSON.stringify(e.meta)).not.toMatch(/wolny/);
      expect(e.payload).toBeDefined();
    }
  });

  it.each(['viewer', 'approver'] as const)('rola %s jest odrzucona (FORBIDDEN) i nic nie zapisuje', async (role) => {
    const { deps, policies } = setup(green);
    const r = await setPolicy(deps, req({ actor: { id: ADMIN.id, role } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
    expect(policies.writes).toBe(0);
  });

  it.each(['', '   '])('pusty powód "%s" jest odrzucony (VALIDATION_FAILED)', async (reason) => {
    const { deps, policies } = setup();
    const r = await setPolicy(deps, req({ reason }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
    expect(policies.writes).toBe(0);
  });

  it.each([0, 5, 2.5, Number.NaN])('niepoprawny poziom %s jest odrzucony', async (lvl) => {
    const { deps, policies } = setup(green);
    const r = await setPolicy(deps, req({ effectiveAutonomy: lvl }));
    expect(r.ok).toBe(false);
    expect(policies.writes).toBe(0);
  });

  it('L3 i L4 odrzucone bez zielonego CI skilla (domyślna bramka zamknięta)', async () => {
    const { deps, policies, audit } = setup();
    for (const lvl of [3, 4]) {
      const r = await setPolicy(deps, req({ effectiveAutonomy: lvl }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
    }
    expect(policies.writes).toBe(0);
    expect(audit.entries.map((e) => e.meta?.['result'])).toEqual(['rejected', 'rejected']);
    expect(audit.entries[0]?.meta?.['reason_code']).toBe('FORBIDDEN');
  });

  it('L3 przechodzi, gdy bramka CI jest zielona dla celu', async () => {
    const asked: string[] = [];
    const { deps, policies } = setup({ isGreen: async (_s, t) => { asked.push(String(t)); return true; } });
    const r = await setPolicy(deps, req({ effectiveAutonomy: 3 }));
    expect(r.ok).toBe(true);
    expect(asked).toEqual([AGENT]);
    expect((await policies.get('agent', AGENT))?.effectiveAutonomy).toBe(3);
  });

  it('bramka rzucająca wyjątek = odmowa (fail closed)', async () => {
    const { deps, policies } = setup({ isGreen: async () => { throw new Error('db down'); } });
    const r = await setPolicy(deps, req({ effectiveAutonomy: 4 }));
    expect(r.ok).toBe(false);
    expect(policies.writes).toBe(0);
  });

  it('effective powyżej max_autonomy jest odrzucone', async () => {
    const { deps } = setup(green);
    const r = await setPolicy(deps, req({ effectiveAutonomy: 3, maxAutonomy: 2 }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('VALIDATION_FAILED');
  });

  it('bez maxAutonomy używa istniejącego limitu, a dla nowego wiersza L1', async () => {
    const { deps, policies } = setup(green);
    const first = await setPolicy(deps, req({ effectiveAutonomy: 2, maxAutonomy: undefined }));
    expect(first.ok).toBe(false);
    policies.seed('agent', AGENT, 3, 1);
    const second = await setPolicy(deps, req({ effectiveAutonomy: 3, maxAutonomy: undefined }));
    expect(second.ok).toBe(true);
  });

  it('obniżenie (L4 do L1) nie wymaga bramki CI', async () => {
    const { deps, policies } = setup();
    policies.seed('agent', AGENT, 4, 4);
    const r = await setPolicy(deps, req({ effectiveAutonomy: 1 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.promoted).toBe(false);
  });

  it('scope instance bez target_id; agent wymaga target_id', async () => {
    const { deps } = setup();
    expect((await setPolicy(deps, req({ scope: 'instance', targetId: null }))).ok).toBe(true);
    expect((await setPolicy(deps, req({ scope: 'instance', targetId: AGENT }))).ok).toBe(false);
    expect((await setPolicy(deps, req({ scope: 'agent', targetId: null }))).ok).toBe(false);
  });
});
