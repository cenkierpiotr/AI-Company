import { parseEnvelope, type Envelope } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { FakeInboxSink, InMemoryAutonomyConfig, InMemoryIntentStore, PolicyEngine } from '../../src/policy/engine.js';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { checkUntrustedExecParams, EXEC_PARAMS } from '../../src/policy/rules/quarantine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const AGENT = '11111111-1111-4111-8111-111111111111';
const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 500;

function intent(type: string, payload: Record<string, unknown>): Envelope {
  seq += 1;
  return parseEnvelope({
    id: URN(seq), instance: 'acme', spec_version: '1', schema_version: '1.0.0', type,
    source: 'agent-worker', actor: { kind: 'agent', id: AGENT }, intent_id: URN(seq), causation_depth: 0,
    correlation_id: URN(seq + 1000), causation_id: URN(seq + 2000), idempotency_key: `q-${seq}`,
    ts: '2026-11-30T10:00:00Z', taint: { sources: ['email:a@b.pl'] }, payload,
  });
}

function engine(): PolicyEngine {
  const audit = new FakeAuditSink();
  return new PolicyEngine({
    killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
    audit,
    inbox: new FakeInboxSink(),
    intents: new InMemoryIntentStore(),
    autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])),
    aiLabel: new InMemoryAiLabelSettings(),
  });
}

describe('reguła: untrusted w parametrze wykonawczym', () => {
  it('lista parametrów wykonawczych obejmuje płatność i adresatów', () => {
    expect(EXEC_PARAMS['intent.payment.prepare']).toEqual(expect.arrayContaining(['amount', 'iban', 'recipient']));
    expect(EXEC_PARAMS['intent.email.draft_new']).toEqual(expect.arrayContaining(['to']));
  });

  it('czysta funkcja: untrusted + brak zatwierdzenia = naruszenie', () => {
    const r = checkUntrustedExecParams({
      type: 'intent.payment.prepare',
      payload: { iban: 'PL61109010140000071219812874', amount: 100, untrusted_fields: ['iban'] },
    });
    expect(r).toEqual({ ok: false, fields: ['iban'] });
  });

  it('pole untrusted spoza parametrów wykonawczych jest dozwolone', () => {
    expect(checkUntrustedExecParams({ type: 'intent.email.draft_reply', payload: { subject: 'x', untrusted_fields: ['subject'] } }).ok).toBe(true);
  });

  it('zatwierdzenie człowieka odblokowuje parametr', () => {
    const r = checkUntrustedExecParams({
      type: 'intent.payment.prepare',
      payload: { iban: 'PL1', untrusted_fields: ['iban'], human_approval: { approval_id: 'ap-1', approved_by: 'human:u1' } },
    });
    expect(r.ok).toBe(true);
  });

  it('zatwierdzenie nie od człowieka nie liczy się', () => {
    const r = checkUntrustedExecParams({
      type: 'intent.payment.prepare',
      payload: { iban: 'PL1', untrusted_fields: ['iban'], human_approval: { approval_id: 'ap-1', approved_by: 'agent:x' } },
    });
    expect(r.ok).toBe(false);
  });

  it('engine odrzuca intencję kodem APPROVAL_REQUIRED i audytuje regułę', async () => {
    const d = await engine().decide(intent('intent.payment.prepare', { iban: 'PL1', amount: 5, untrusted_fields: ['iban'] }));
    expect(d.status).toBe('rejected');
    if (d.status === 'rejected') {
      expect(d.error.code).toBe('APPROVAL_REQUIRED');
      expect(d.rule).toBe('quarantine.untrusted_exec_param');
    }
  });

  it('engine przepuszcza (jako szkic) intencję bez untrusted w parametrach wykonawczych', async () => {
    const d = await engine().decide(intent('intent.email.draft_reply', { subject: 'x', untrusted_fields: ['subject'] }));
    expect(d.status).toBe('drafted');
  });
});
