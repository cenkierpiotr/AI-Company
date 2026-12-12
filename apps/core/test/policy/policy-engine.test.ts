import { parseEnvelope, type ActionableError, type Envelope } from '@acos/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { applyL1 } from '../../src/policy/rules/l1.js';
import {
  FakeInboxSink,
  InMemoryAutonomyConfig,
  InMemoryIntentStore,
  POLICY_ENGINE_ACTOR_ID,
  PolicyEngine,
  type CommandDraft,
  type PolicyDecision,
} from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const AGENT = '11111111-1111-4111-8111-111111111111';
const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 100;

function intent(over: { type?: string; sources?: string[]; actorKind?: 'agent' | 'human' | 'system'; actorId?: string } = {}): Envelope {
  seq += 1;
  return parseEnvelope({
    id: URN(seq),
    instance: 'acme',
    spec_version: '1',
    schema_version: '1.0.0',
    type: over.type ?? 'intent.email.draft_reply',
    source: 'agent-worker',
    actor: { kind: over.actorKind ?? 'agent', id: over.actorId ?? AGENT },
    intent_id: URN(seq),
    causation_depth: 0,
    correlation_id: URN(seq + 1000),
    causation_id: URN(seq + 2000),
    idempotency_key: `k-${seq}`,
    ts: '2026-11-30T10:00:00Z',
    taint: { sources: over.sources ?? ['human:u1'] },
    payload: { thread: 't-1' },
  });
}

function setup(cfg: { agentMax?: number | null; instanceDefault?: number } = {}) {
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const inbox = new FakeInboxSink();
  const intents = new InMemoryIntentStore();
  const autonomy = new InMemoryAutonomyConfig(
    cfg.instanceDefault ?? 1,
    new Map(cfg.agentMax === null ? [] : [[AGENT, cfg.agentMax ?? 1]]),
  );
  const engine = new PolicyEngine({ killSwitch, audit, inbox, intents, autonomy, aiLabel: new InMemoryAiLabelSettings() });
  return { audit, killSwitch, inbox, intents, engine };
}

const asRejected = (d: PolicyDecision): { error: ActionableError; rule: string } => {
  if (d.status !== 'rejected') throw new Error(`oczekiwano rejected, jest ${d.status}`);
  return d;
};

describe('reguły L1 (czyste)', () => {
  it('zaufana intencja daje szkic bez wymogu podglądu treści', () => {
    expect(applyL1({ type: 'intent.email.draft_reply', taint: 'trusted' })).toEqual({
      mode: 'draft',
      requiresContentPreview: false,
      rule: 'l1.draft',
    });
  });
  it('taint=untrusted wymusza podgląd treści', () => {
    expect(applyL1({ type: 'intent.email.draft_reply', taint: 'untrusted' })).toMatchObject({
      mode: 'draft',
      requiresContentPreview: true,
      rule: 'l1.draft_untrusted_preview',
    });
  });
});

describe('PolicyEngine v0 (tabela: typ, taint, autonomia, kill-switch)', () => {
  const cases: {
    name: string;
    type: string;
    sources: string[];
    agentMax: number | null;
    instanceDefault: number;
    killGlobal?: boolean;
    killAgent?: boolean;
    expectStatus: 'drafted' | 'rejected';
    expectPreview?: boolean;
    expectCode?: string;
    expectRule?: string;
  }[] = [
    { name: 'znany typ, zaufany, L1', type: 'intent.email.draft_reply', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, expectStatus: 'drafted', expectPreview: false },
    { name: 'znany typ, wewnętrzny taint', type: 'intent.email.draft_reply', sources: ['agent:a2'], agentMax: 1, instanceDefault: 1, expectStatus: 'drafted', expectPreview: false },
    { name: 'taint untrusted wymaga podglądu', type: 'intent.email.draft_reply', sources: ['email:obcy'], agentMax: 1, instanceDefault: 1, expectStatus: 'drafted', expectPreview: true },
    { name: 'manifest L4 nie podnosi ponad L1', type: 'intent.task.create', sources: ['human:u1'], agentMax: 4, instanceDefault: 1, expectStatus: 'drafted', expectPreview: false },
    { name: 'nieznany typ intencji', type: 'intent.nieznana.akcja', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, expectStatus: 'rejected', expectCode: 'VALIDATION_FAILED', expectRule: 'unknown_type' },
    { name: 'typ spoza przestrzeni intent.*', type: 'cmd.email.send', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, expectStatus: 'rejected', expectCode: 'FORBIDDEN', expectRule: 'subject_acl' },
    { name: 'nieznany agent', type: 'intent.email.draft_reply', sources: ['human:u1'], agentMax: null, instanceDefault: 1, expectStatus: 'rejected', expectCode: 'FORBIDDEN', expectRule: 'unknown_agent' },
    { name: 'ustawienie instancji L2 (zabronione w M0)', type: 'intent.email.draft_reply', sources: ['human:u1'], agentMax: 1, instanceDefault: 2, expectStatus: 'rejected', expectCode: 'INTERNAL', expectRule: 'autonomy_config' },
    { name: 'globalny kill-switch', type: 'intent.email.draft_reply', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, killGlobal: true, expectStatus: 'rejected', expectCode: 'FORBIDDEN', expectRule: 'kill_switch' },
    { name: 'kill-switch agenta', type: 'intent.email.draft_reply', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, killAgent: true, expectStatus: 'rejected', expectCode: 'FORBIDDEN', expectRule: 'kill_switch' },
    { name: 'kill-switch ma pierwszeństwo przed nieznanym typem', type: 'intent.nieznana.akcja', sources: ['human:u1'], agentMax: 1, instanceDefault: 1, killGlobal: true, expectStatus: 'rejected', expectCode: 'FORBIDDEN', expectRule: 'kill_switch' },
  ];

  it.each(cases)('$name', async (c) => {
    const { engine, killSwitch, inbox, intents } = setup({ agentMax: c.agentMax, instanceDefault: c.instanceDefault });
    if (c.killGlobal) await killSwitch.engage({ scope: 'global' }, { kind: 'human', id: 'admin' }, 'test');
    if (c.killAgent) await killSwitch.engage({ scope: 'agent', targetId: AGENT }, { kind: 'human', id: 'admin' }, 'test');
    const env = intent({ type: c.type, sources: c.sources });
    const d = await engine.decide(env);
    expect(d.status).toBe(c.expectStatus);
    if (d.status === 'drafted') {
      expect(d.autonomy).toBe(1);
      expect(d.requiresContentPreview).toBe(c.expectPreview);
      expect(d.draft.mode).toBe('draft');
      expect(d.draft.subject).toBe(c.type.replace('intent.', 'cmd.'));
      expect(inbox.items).toHaveLength(1);
      expect(inbox.items[0]).toMatchObject({ intentId: d.intentId, requiresContentPreview: c.expectPreview });
      expect(intents.records.get(d.intentId)?.status).toBe('drafted');
    } else {
      if (d.status !== 'rejected') throw new Error(`oczekiwano rejected, jest ${d.status}`);
      expect(d.error.code).toBe(c.expectCode);
      expect(d.error.fix_hint.length).toBeGreaterThan(0);
      expect(d.rule).toBe(c.expectRule);
      expect(inbox.items).toHaveLength(0);
      expect(intents.records.get(d.intentId)?.status).toBe('rejected');
    }
  });

  it('nie-agent (człowiek, system) nie może zgłaszać intencji', async () => {
    for (const actorKind of ['human', 'system'] as const) {
      const { engine } = setup();
      const d = asRejected(await engine.decide(intent({ actorKind })));
      expect(d.error.code).toBe('FORBIDDEN');
      expect(d.rule).toBe('actor_not_agent');
    }
  });

  it('kill-switch odrzuca intencję w czasie krótszym niż 1 s', async () => {
    const { engine, killSwitch } = setup();
    await killSwitch.engage({ scope: 'global' }, { kind: 'human', id: 'admin' }, 'test');
    const t0 = Date.now();
    const d = await engine.decide(intent());
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(d.status).toBe('rejected');
  });

  it('ponowne zgłoszenie tej samej koperty jest odrzucone (idempotencja)', async () => {
    const { engine, inbox } = setup();
    const env = intent();
    expect((await engine.decide(env)).status).toBe('drafted');
    const d = asRejected(await engine.decide(env));
    expect(d.error.code).toBe('CONFLICT');
    expect(d.rule).toBe('duplicate');
    expect(inbox.items).toHaveLength(1);
  });

  it('decyzja trafia do audytu (bez PII), z aktorem policy-engine', async () => {
    const { engine, audit } = setup();
    const ok = await engine.decide(intent({ sources: ['email:obcy'] }));
    const bad = await engine.decide(intent({ type: 'intent.nieznana.akcja' }));
    const actions = audit.entries.filter((e) => e.action.startsWith('policy.'));
    expect(actions.map((e) => e.action)).toEqual(['policy.intent.drafted', 'policy.intent.rejected']);
    expect(actions[0]).toMatchObject({
      actor: { kind: 'system', id: POLICY_ENGINE_ACTOR_ID },
      meta: { intent_id: ok.intentId, agent_id: AGENT, decision: 'drafted', rule: 'l1.draft_untrusted_preview' },
    });
    expect(actions[1]?.meta).toMatchObject({ intent_id: bad.intentId, decision: 'rejected', rule: 'unknown_type' });
    expect(JSON.stringify(actions)).not.toContain('t-1');
  });

  it('błąd audytu przerywa decyzję i nie zostawia pozycji w inboxie', async () => {
    const { engine, inbox, audit } = setup();
    audit.append = async () => {
      throw new Error('audyt niedostępny');
    };
    await expect(engine.decide(intent())).rejects.toThrow(/audyt/);
    expect(inbox.items).toHaveLength(0);
  });

  it('wynik nigdy nie jest komendą execute (typ)', () => {
    expectTypeOf<CommandDraft['mode']>().toEqualTypeOf<'draft'>();
    expectTypeOf<Extract<PolicyDecision, { status: 'drafted' }>['draft']>().toEqualTypeOf<CommandDraft>();
  });
});

describe('PolicyEngine: limit causation_depth (M2-T05)', () => {
  it('intencja o glebokosci ponad limit z ustawien jest odrzucona regula depth_exceeded', async () => {
    const audit = new FakeAuditSink();
    const engine = new PolicyEngine({
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
      audit,
      inbox: new FakeInboxSink(),
      intents: new InMemoryIntentStore(),
      autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])),
      aiLabel: new InMemoryAiLabelSettings(),
      maxCausationDepth: async () => 2,
    });
    const env = { ...intent(), causation_depth: 3 };
    const d = await engine.decide(env);
    expect(d.status).toBe('rejected');
    if (d.status === 'rejected') {
      expect(d.rule).toBe('depth_exceeded');
      expect(d.error.code).toBe('DEPTH_EXCEEDED');
    }
  });
});
