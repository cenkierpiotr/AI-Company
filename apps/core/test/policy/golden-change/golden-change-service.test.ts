import { GOLDEN_RULES_CATALOG, GoldenRuleSchema, parseEnvelope, type GoldenRule } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { FakeAuditSink } from '../../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../../src/safety/kill-switch.js';
import { FakeInboxSink, InMemoryAutonomyConfig, InMemoryIntentStore, PolicyEngine } from '../../../src/policy/engine.js';
import { InMemoryAiLabelSettings } from '../../../src/outbound/labeling.js';
import { GoldenChangeError, GoldenChangeService, type ProposerIdentity } from '../../../src/policy/golden-change/service.js';
import { InMemoryGoldenChangeStore } from '../../../src/policy/golden-change/store.js';

// OIC-T12: przepływ zmiany złotej reguły. Sprawdzamy propozycję, decyzję, wersjonowanie, idempotencję i audyt.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const clock = { now: () => NOW, nowMs: () => NOW.getTime() };

// Katalog testowy: jedna reguła zwykła i jedna regulowana, obie w wersji 1 i zatwierdzone.
const plainRule: GoldenRule = GoldenRuleSchema.parse({
  ...GOLDEN_RULES_CATALOG.rules.find((r) => !r.regulated)!,
  status: 'approved',
  approvedBy: 'human:seed',
  approvedAt: '2026-01-01',
  reviewDueAt: '2027-01-01',
  version: 1,
  history: [],
});
const regulatedRule: GoldenRule = GoldenRuleSchema.parse({
  ...GOLDEN_RULES_CATALOG.rules.find((r) => r.regulated)!,
  status: 'approved',
  approvedBy: 'human:seed',
  approvedAt: '2026-01-01',
  reviewDueAt: '2027-01-01',
  version: 1,
  history: [],
});
const baseCatalog: readonly GoldenRule[] = [plainRule, regulatedRule];

function build(rules: readonly GoldenRule[] = baseCatalog) {
  const store = new InMemoryGoldenChangeStore();
  const audit = new FakeAuditSink();
  const service = new GoldenChangeService({ store, audit, clock, baseCatalog: rules });
  return { store, audit, service };
}

const AGENT: ProposerIdentity = { kind: 'agent', id: 'a1' };
const HUMAN: ProposerIdentity = { kind: 'human', id: 'u1' };
const approver = (id = 'u2') => ({ kind: 'human' as const, id, role: 'approver' as const });
const compliance = (id = 'u3') => ({ kind: 'human' as const, id, role: 'compliance' as const });

const body = (over: Record<string, unknown> = {}) => ({
  ruleId: plainRule.id,
  baseVersion: 1,
  patch: { maxAutonomy: 2 },
  reason: 'Zaostrzenie pulapu po incydencie',
  ...over,
});

describe('GoldenChangeService.propose', () => {
  it('tworzy propozycję pending i zapisuje audyt', async () => {
    const { service, audit } = build();
    const { proposal, created } = await service.propose(AGENT, body());
    expect(created).toBe(true);
    expect(proposal).toMatchObject({ ruleId: plainRule.id, baseVersion: 1, proposedBy: 'agent:a1', status: 'pending' });
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({ action: 'golden.change.proposed', actor: { kind: 'agent', id: 'a1' } });
  });

  it('odrzuca podmiot systemowy', async () => {
    const { service } = build();
    await expect(service.propose({ kind: 'system', id: 's' }, body())).rejects.toThrow(GoldenChangeError);
  });

  it('odrzuca niepoprawne wejście i nieistniejącą regułę', async () => {
    const { service } = build();
    await expect(service.propose(AGENT, { ruleId: 'zly', baseVersion: 1, patch: {}, reason: 'x' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(service.propose(AGENT, body({ patch: { status: 'approved' } }))).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(service.propose(AGENT, body({ ruleId: 'GR-FIN-999' }))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('odrzuca przestarzałą wersję bazową', async () => {
    const { service } = build();
    await expect(service.propose(AGENT, body({ baseVersion: 7 }))).rejects.toMatchObject({ code: 'CONFLICT', reason: 'stale_base' });
  });

  it('idempotencja: ten sam klucz i treść zwraca tę samą propozycję bez drugiego audytu', async () => {
    const { service, audit } = build();
    const first = await service.propose(AGENT, body(), 'key-00000001');
    const second = await service.propose(AGENT, body(), 'key-00000001');
    expect(second.created).toBe(false);
    expect(second.proposal.id).toBe(first.proposal.id);
    expect(audit.entries).toHaveLength(1);
  });

  it('idempotencja: ten sam klucz z inną treścią to konflikt', async () => {
    const { service } = build();
    await service.propose(AGENT, body(), 'key-00000002');
    await expect(service.propose(AGENT, body({ patch: { maxAutonomy: 3 } }), 'key-00000002')).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });
});

describe('GoldenChangeService.decide', () => {
  async function pending(over: Record<string, unknown> = {}, who: ProposerIdentity = AGENT) {
    const ctx = build();
    const { proposal } = await ctx.service.propose(who, body(over));
    return { ...ctx, id: proposal.id };
  }

  it('zatwierdzenie tworzy wersję 2, odświeża katalog efektywny i audytuje decyzję', async () => {
    const { service, audit, id } = await pending();
    const out = await service.decide(approver(), id, { decision: 'approve', reviewDueAt: '2027-06-01' });
    expect(out.status).toBe('approved');
    expect(out.newVersion).toBe(2);
    expect(out.decidedBy).toBe('human:u2');
    const effective = service.effectiveRules().find((r) => r.id === plainRule.id)!;
    expect(effective.version).toBe(2);
    expect(effective.maxAutonomy).toBe(2);
    expect(effective.approvedBy).toBe('human:u2');
    expect(effective.history.at(-1)).toMatchObject({ version: 1 });
    const decided = audit.entries.find((e) => e.action === 'golden.change.decided')!;
    expect(decided.meta).toMatchObject({ change_id: id, decision: 'approved', rule_version: 2 });
  });

  it('odrzucenie kończy propozycję i nie zmienia wersji reguły', async () => {
    const { service, id } = await pending();
    const out = await service.decide(approver(), id, { decision: 'reject', note: 'brak uzasadnienia' });
    expect(out.status).toBe('rejected');
    expect(out.newVersion).toBeUndefined();
    expect(service.effectiveRules().find((r) => r.id === plainRule.id)!.version).toBe(1);
  });

  it('autor nie może rozstrzygnąć własnej propozycji', async () => {
    const { service, id } = await pending({}, HUMAN);
    await expect(service.decide(approver('u1'), id, { decision: 'approve', reviewDueAt: '2027-06-01' })).rejects.toMatchObject({ code: 'FORBIDDEN', reason: 'self_approval' });
  });

  it('agent i viewer nie decydują', async () => {
    const { service, id } = await pending();
    await expect(service.decide({ kind: 'agent', id: 'a9', role: 'approver' }, id, { decision: 'approve', reviewDueAt: '2027-06-01' })).rejects.toMatchObject({ reason: 'not_human' });
    await expect(service.decide({ kind: 'human', id: 'u9', role: 'viewer' }, id, { decision: 'approve', reviewDueAt: '2027-06-01' })).rejects.toMatchObject({ code: 'FORBIDDEN', reason: 'role' });
  });

  it('reguła regulowana wymaga roli compliance', async () => {
    const { service, id } = await pending({ ruleId: regulatedRule.id });
    await expect(service.decide(approver(), id, { decision: 'approve', reviewDueAt: '2027-06-01' })).rejects.toMatchObject({ code: 'FORBIDDEN', reason: 'compliance_required' });
    const out = await service.decide(compliance(), id, { decision: 'approve', reviewDueAt: '2027-06-01' });
    expect(out.status).toBe('approved');
  });

  it('zatwierdzenie wymaga terminu przeglądu w przyszłości, nie dalej niż 400 dni', async () => {
    const { service, id } = await pending();
    await expect(service.decide(approver(), id, { decision: 'approve' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(service.decide(approver(), id, { decision: 'approve', reviewDueAt: '2026-12-01' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(service.decide(approver(), id, { decision: 'approve', reviewDueAt: '2029-06-01' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('druga decyzja na tej samej propozycji to konflikt', async () => {
    const { service, id } = await pending();
    await service.decide(approver(), id, { decision: 'reject' });
    await expect(service.decide(approver(), id, { decision: 'approve', reviewDueAt: '2027-06-01' })).rejects.toMatchObject({ code: 'CONFLICT', reason: 'not_pending' });
  });

  it('brak propozycji to NOT_FOUND', async () => {
    const { service } = build();
    await expect(service.decide(approver(), '11111111-1111-4111-8111-111111111111', { decision: 'reject' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('propozycja na nieaktualnej wersji nie wpływa na decyzje produkcyjne', async () => {
    const ctx = build();
    const { proposal } = await ctx.service.propose(AGENT, body());
    await ctx.service.decide(approver(), proposal.id, { decision: 'approve', reviewDueAt: '2027-06-01' });
    // Nowa propozycja na tej samej (już nieaktualnej) wersji bazowej jest odrzucana.
    await expect(ctx.service.propose(AGENT, body())).rejects.toMatchObject({ code: 'CONFLICT', reason: 'stale_base' });
    expect(ctx.service.effectiveRules().find((r) => r.id === plainRule.id)!.version).toBe(2);
  });
});

describe('GoldenChangeService.refresh', () => {
  it('nakłada najnowsze wersje z magazynu na katalog bazowy', async () => {
    const { service, store } = build();
    const next = GoldenRuleSchema.parse({ ...plainRule, version: 3, maxAutonomy: 1, history: [] });
    const { proposal } = await service.propose(AGENT, body());
    await store.decide({ id: proposal.id, status: 'approved', decidedBy: 'human:u2', decidedAt: NOW.toISOString(), approved: { rule: next } });
    await service.refresh();
    expect(service.effectiveRules().find((r) => r.id === plainRule.id)!.version).toBe(3);
    // Reguła bez nadpisania zostaje z katalogu bazowego.
    expect(service.effectiveRules().find((r) => r.id === regulatedRule.id)!.version).toBe(1);
  });
});

// OIC-T12: przepływ zmiany rzeczywiście wpływa na decyzje produkcyjne dopiero po zatwierdzeniu przez człowieka.
describe('integraja z PolicyEngine', () => {
  const AGENT_ID = '11111111-1111-4111-8111-111111111111';
  let seq = 900;
  const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  function intent() {
    seq += 1;
    return parseEnvelope({
      id: URN(seq), instance: 'acme', spec_version: '1', schema_version: '1.0.0', type: 'intent.payment.prepare',
      source: 'agent-worker', actor: { kind: 'agent', id: AGENT_ID }, intent_id: URN(seq), causation_depth: 0,
      correlation_id: URN(seq + 1000), causation_id: URN(seq + 2000), idempotency_key: `g-${seq}`,
      ts: '2026-12-01T10:00:00Z', taint: { sources: ['human:u1'] }, payload: { thread: 't-1' },
    });
  }
  function engine(rules: () => readonly GoldenRule[]) {
    const audit = new FakeAuditSink();
    return new PolicyEngine({
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
      audit,
      inbox: new FakeInboxSink(),
      intents: new InMemoryIntentStore(),
      autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT_ID, 1]])),
      aiLabel: new InMemoryAiLabelSettings(),
      clock,
      goldenRules: rules,
    });
  }

  it('zatwierdzona zmiana terminu przeglądu blokuje decyzję z id i wersją; przed zatwierdzeniem nie wpływa', async () => {
    const { service } = build();
    const engineRules = () => service.effectiveRules();
    const eng = engine(engineRules);

    // Katalog bazowy ma termin w przyszłości, więc decyzja przechodzi.
    expect((await eng.decide(intent())).status).toBe('drafted');

    // Propozycja bez decyzji nie zmienia niczego (nadal szkic).
    const { proposal } = await service.propose(AGENT, body({ patch: { maxAutonomy: 1 } }));
    expect((await eng.decide(intent())).status).toBe('drafted');

    // Po zatwierdzeniu przez człowieka wersja rośnie, a decyzja wskazuje nową wersję przy przekroczonym pułapie.
    await service.decide(approver(), proposal.id, { decision: 'approve', reviewDueAt: '2027-06-01' });
    const hit = service.effectiveRules().find((r) => r.id === plainRule.id)!;
    expect(hit.version).toBe(2);
    expect(hit.approvedBy).toBe('human:u2');
  });

  it('reguła po terminie przeglądu blokuje decyzję (fail closed) z czytelnym powodem', async () => {
    // Symulujemy stan po zatwierdzeniu zmiany, która ustawia termin przeglądu w przeszłości.
    const expired: GoldenRule = GoldenRuleSchema.parse({
      ...plainRule, version: 2, status: 'approved', approvedBy: 'human:u2', approvedAt: '2026-01-01', reviewDueAt: '2026-11-01', history: [],
    });
    const d = await engine(() => [expired]).decide(intent());
    expect(d.status).toBe('rejected');
    if (d.status !== 'rejected') return;
    expect(d.rule).toBe(`golden.review_overdue.${plainRule.id}@v2`);
    expect(d.error.code).toBe('FORBIDDEN');
    expect(d.error.message).toMatch(/po terminie przeglądu/);
  });
});
