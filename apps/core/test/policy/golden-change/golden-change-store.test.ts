import { GOLDEN_RULES_CATALOG, GoldenRuleSchema, type GoldenRule } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryGoldenChangeStore } from '../../../src/policy/golden-change/store.js';

// OIC-T12: kontrakt magazynu propozycji (implementacja in-memory; Pg ma ten sam kontrakt).

const rule: GoldenRule = GoldenRuleSchema.parse({
  ...GOLDEN_RULES_CATALOG.rules.find((r) => !r.regulated)!,
  status: 'approved', approvedBy: 'human:seed', approvedAt: '2026-01-01', reviewDueAt: '2027-01-01', version: 1, history: [],
});

const proposal = (over: Partial<Parameters<InMemoryGoldenChangeStore['insert']>[0]> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  ruleId: rule.id,
  baseVersion: 1,
  proposedBy: 'agent:a1',
  patch: { maxAutonomy: 2 },
  reason: 'Zaostrzenie pulapu po incydencie',
  status: 'pending' as const,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('InMemoryGoldenChangeStore', () => {
  it('insert tworzy wpis, get go zwraca', async () => {
    const store = new InMemoryGoldenChangeStore();
    const p = proposal();
    expect((await store.insert(p)).created).toBe(true);
    expect(await store.get(p.id)).toMatchObject({ id: p.id, status: 'pending' });
    expect(await store.get('brak')).toBeUndefined();
  });

  it('idempotencja per autor i klucz; inny autor to nowa propozycja', async () => {
    const store = new InMemoryGoldenChangeStore();
    const a = proposal();
    const b = proposal({ id: '22222222-2222-4222-8222-222222222222' });
    expect((await store.insert(a, 'key-00000001')).created).toBe(true);
    const again = await store.insert(b, 'key-00000001');
    expect(again.created).toBe(false);
    expect(again.proposal.id).toBe(a.id);
    // Ten sam klucz innego autora nie koliduje.
    const other = await store.insert(proposal({ id: '33333333-3333-4333-8333-333333333333', proposedBy: 'human:u1' }), 'key-00000001');
    expect(other.created).toBe(true);
  });

  it('list filtruje po statusie i sortuje po createdAt', async () => {
    const store = new InMemoryGoldenChangeStore();
    await store.insert(proposal({ id: '11111111-1111-4111-8111-111111111111', createdAt: '2026-12-02T00:00:00.000Z' }));
    await store.insert(proposal({ id: '22222222-2222-4222-8222-222222222222', createdAt: '2026-12-01T00:00:00.000Z' }));
    const all = await store.list();
    expect(all.map((p) => p.createdAt)).toEqual(['2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z']);
    expect(await store.list('approved')).toHaveLength(0);
    expect(await store.list('pending')).toHaveLength(2);
  });

  it('decide rozstrzyga raz; drugi raz zwraca false', async () => {
    const store = new InMemoryGoldenChangeStore();
    await store.insert(proposal());
    const d = { id: '11111111-1111-4111-8111-111111111111', status: 'rejected' as const, decidedBy: 'human:u2', decidedAt: '2026-12-01T11:00:00.000Z' };
    expect(await store.decide(d)).toBe(true);
    expect(await store.decide(d)).toBe(false);
    expect(await store.get(d.id)).toMatchObject({ status: 'rejected', decidedBy: 'human:u2' });
  });

  it('zatwierdzenie zapisuje nową wersję w latestVersions', async () => {
    const store = new InMemoryGoldenChangeStore();
    await store.insert(proposal());
    const next = GoldenRuleSchema.parse({ ...rule, version: 2, maxAutonomy: 2, approvedBy: 'human:u2', approvedAt: '2026-12-01' });
    await store.decide({
      id: '11111111-1111-4111-8111-111111111111', status: 'approved', decidedBy: 'human:u2',
      decidedAt: '2026-12-01T11:00:00.000Z', approved: { rule: next },
    });
    expect(await store.latestVersions()).toMatchObject([{ id: rule.id, version: 2 }]);
    expect((await store.get('11111111-1111-4111-8111-111111111111'))?.newVersion).toBe(2);
  });

  it('latestVersions zwraca po jednej wersji na regułę (najnowszą)', async () => {
    const store = new InMemoryGoldenChangeStore();
    const v2 = GoldenRuleSchema.parse({ ...rule, version: 2, approvedBy: 'human:u2', approvedAt: '2026-12-01' });
    const v3 = GoldenRuleSchema.parse({ ...rule, version: 3, approvedBy: 'human:u3', approvedAt: '2026-12-02' });
    // deca zapisuje wersję tylko dla istniejącej propozycji pending.
    await store.insert(proposal({ id: '11111111-1111-4111-8111-111111111112' }));
    await store.insert(proposal({ id: '11111111-1111-4111-8111-111111111113' }));
    await store.decide({ id: '11111111-1111-4111-8111-111111111112', status: 'approved', decidedBy: 'human:u2', decidedAt: '2026-12-01T00:00:00.000Z', approved: { rule: v2 } });
    await store.decide({ id: '11111111-1111-4111-8111-111111111113', status: 'approved', decidedBy: 'human:u3', decidedAt: '2026-12-02T00:00:00.000Z', approved: { rule: v3 } });
    expect(await store.latestVersions()).toMatchObject([{ id: rule.id, version: 3 }]);
  });
});
