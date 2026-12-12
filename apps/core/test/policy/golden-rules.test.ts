import { GOLDEN_RULES_APPROVALS, GOLDEN_RULES_CATALOG, GoldenRuleSchema, parseEnvelope, type GoldenRule, type GoldenRulesApproval } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { FakeInboxSink, InMemoryAutonomyConfig, InMemoryIntentStore, PolicyEngine } from '../../src/policy/engine.js';
import { evaluateGoldenRules } from '../../src/policy/rules/golden.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const AGENT = '11111111-1111-4111-8111-111111111111';
const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 500;

function intent(type: string) {
  seq += 1;
  return parseEnvelope({
    id: URN(seq), instance: 'acme', spec_version: '1', schema_version: '1.0.0', type, source: 'agent-worker',
    actor: { kind: 'agent', id: AGENT }, intent_id: URN(seq), causation_depth: 0,
    correlation_id: URN(seq + 1000), causation_id: URN(seq + 2000), idempotency_key: `g-${seq}`,
    ts: '2026-12-01T10:00:00Z', taint: { sources: ['human:u1'] }, payload: { thread: 't-1' },
  });
}

const approved = (over: Partial<GoldenRule> = {}): GoldenRule =>
  GoldenRuleSchema.parse({
    ...GOLDEN_RULES_CATALOG.rules.find((r) => r.trigger.kind === 'intent' && r.trigger.value === 'intent.payment.prepare'),
    status: 'approved', regulated: false, approvedBy: 'human:u1', approvedAt: '2026-12-01', ...over,
  });

const NOW = { now: () => new Date('2026-12-01T10:00:00Z'), nowMs: () => Date.parse('2026-12-01T10:00:00Z') };

function engineWith(rules?: GoldenRule[], agentMax = 1) {
  const audit = new FakeAuditSink();
  return new PolicyEngine({
    killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit), audit,
    inbox: new FakeInboxSink(), intents: new InMemoryIntentStore(),
    autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, agentMax]])),
    aiLabel: new InMemoryAiLabelSettings(),
    clock: NOW,
    ...(rules ? { goldenRules: () => rules } : {}),
  });
}

describe('ewaluator złotych reguł (T12 szkielet)', () => {
  it('ignoruje reguły inne niż approved i inne wyzwalacze', () => {
    const r = evaluateGoldenRules(GOLDEN_RULES_CATALOG.rules, { type: 'intent.payment.prepare', autonomy: 2 });
    expect(r).toEqual({ hits: [], autonomyCeiling: null, overdue: null, exceeded: null });
    expect(evaluateGoldenRules([approved()], { type: 'intent.task.create', autonomy: 2 }).hits).toEqual([]);
  });
  it('zwraca trafienia i najniższy pułap autonomii', () => {
    const r = evaluateGoldenRules([approved(), approved({ id: 'GR-FIN-009', maxAutonomy: 3 })], { type: 'intent.payment.prepare', autonomy: 2 });
    expect(r.hits.length).toBe(2);
    expect(r.autonomyCeiling).toBe(1);
    expect(r.hits[0]?.version).toBe(1);
  });
  it('reguła po terminie przeglądu jest oznaczona i nie liczy się do pułapu', () => {
    const r = evaluateGoldenRules([approved({ reviewDueAt: '2026-11-30' })], { type: 'intent.payment.prepare', autonomy: 1, today: '2026-12-01' });
    expect(r.overdue?.ruleId).toBe('GR-FIN-001');
    expect(r.autonomyCeiling).toBeNull();
    expect(r.exceeded).toBeNull();
    expect(evaluateGoldenRules([approved({ reviewDueAt: '2026-12-01' })], { type: 'intent.payment.prepare', autonomy: 1, today: '2026-12-01' }).overdue).toBeNull();
  });
  it('przekroczony pułap wskazuje regułę do eskalacji', () => {
    const r = evaluateGoldenRules([approved()], { type: 'intent.payment.prepare', autonomy: 2, today: '2026-12-01' });
    expect(r.exceeded?.ruleId).toBe('GR-FIN-001');
  });
});

describe('policy-engine z goldenRules', () => {
  it('bez zależności zachowanie bez zmian (szkic)', async () => {
    expect((await engineWith().decide(intent('intent.payment.prepare'))).status).toBe('drafted');
  });
  it('same szkice katalogu nie zmieniają decyzji', async () => {
    expect((await engineWith([...GOLDEN_RULES_CATALOG.rules]).decide(intent('intent.payment.prepare'))).status).toBe('drafted');
  });
  // W M0 efektywna autonomia to zawsze L1, a pułap reguły >= 1, więc gałąź APPROVAL_REQUIRED jest nieosiągalna do M4; pokrywa ją test ewaluatora.
  it('zatwierdzona reguła z pułapem L1 przy autonomii L1: szkic', async () => {
    expect((await engineWith([approved()], 1).decide(intent('intent.payment.prepare'))).status).toBe('drafted');
  });
  it('reguła po terminie przeglądu blokuje decyzję z id, wersją i czytelnym powodem; audyt zapisuje regułę', async () => {
    const audit = new FakeAuditSink();
    const engine = new PolicyEngine({
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit), audit,
      inbox: new FakeInboxSink(), intents: new InMemoryIntentStore(),
      autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])), aiLabel: new InMemoryAiLabelSettings(),
      clock: NOW, goldenRules: () => [approved({ reviewDueAt: '2026-11-30', version: 3 })],
    });
    const d = await engine.decide(intent('intent.payment.prepare'));
    expect(d.status).toBe('rejected');
    if (d.status !== 'rejected') return;
    expect(d.rule).toBe('golden.review_overdue.GR-FIN-001@v3');
    expect(d.error.code).toBe('FORBIDDEN');
    expect(d.error.message).toMatch(/po terminie przeglądu/);
    expect(JSON.stringify(audit.entries)).toContain('golden.review_overdue.GR-FIN-001@v3');
  });
  it('reguła w terminie nie blokuje, a zmiana niezatwierdzona (draft) nie wpływa na decyzje', async () => {
    expect((await engineWith([approved({ reviewDueAt: '2026-12-01' })]).decide(intent('intent.payment.prepare'))).status).toBe('drafted');
    expect((await engineWith([approved({ status: 'draft', approvedBy: undefined, approvedAt: undefined, reviewDueAt: '2020-01-01' })]).decide(intent('intent.payment.prepare'))).status).toBe('drafted');
  });
});

describe('D-04: honorowanie approvedBy ai:* (hash zatwierdzenia)', () => {
  const payment = (): GoldenRule =>
    GOLDEN_RULES_CATALOG.rules.find((r) => r.trigger.kind === 'intent' && r.trigger.value === 'intent.payment.prepare') as GoldenRule;
  const input = { type: 'intent.payment.prepare', autonomy: 3, today: '2026-12-02' };

  it('reguła ai:* z zgodnym rekordem jest egzekwowana', () => {
    const r = evaluateGoldenRules([payment()], input, GOLDEN_RULES_APPROVALS);
    expect(r.hits.length).toBeGreaterThan(0);
    expect(r.exceeded).not.toBeNull();
  });
  it('reguła ai:* bez rekordu zatwierdzenia jest pomijana (fail closed)', () => {
    expect(evaluateGoldenRules([payment()], input, []).hits).toHaveLength(0);
  });
  it('zmiana treści reguły bez nowego zatwierdzenia wyłącza egzekwowanie', () => {
    const changed = { ...payment(), maxAutonomy: 4 } as GoldenRule;
    expect(evaluateGoldenRules([changed], input, GOLDEN_RULES_APPROVALS).hits).toHaveLength(0);
  });
  it('approved bez approvedBy nie jest egzekwowana, human:* jest', () => {
    const noBy = { ...payment() } as Record<string, unknown>;
    delete noBy['approvedBy'];
    expect(evaluateGoldenRules([noBy as unknown as GoldenRule], input, GOLDEN_RULES_APPROVALS).hits).toHaveLength(0);
    expect(evaluateGoldenRules([{ ...payment(), approvedBy: 'human:u1' }], input, []).hits.length).toBeGreaterThan(0);
  });
  it('PolicyEngine honoruje goldenApprovals z deps', async () => {
    const overdue = { ...payment(), reviewDueAt: '2026-11-30' } as GoldenRule;
    const mk = (approvals?: () => readonly GoldenRulesApproval[]) => {
      const audit = new FakeAuditSink();
      return new PolicyEngine({
        killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit), audit,
        inbox: new FakeInboxSink(), intents: new InMemoryIntentStore(),
        autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])), aiLabel: new InMemoryAiLabelSettings(),
        clock: NOW, goldenRules: () => [overdue], ...(approvals ? { goldenApprovals: approvals } : {}),
      });
    };
    expect((await mk(() => GOLDEN_RULES_APPROVALS).decide(intent('intent.payment.prepare'))).status).toBe('rejected');
    expect((await mk().decide(intent('intent.payment.prepare'))).status).toBe('drafted');
  });
});
