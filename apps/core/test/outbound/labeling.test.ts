import { parseEnvelope, type Envelope } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { AI_FOOTER_TEXT, AI_GENERATED_HEADER, AI_SENDER_SUFFIX } from '../../src/templates/ai-label.js';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import {
  FakeInboxSink,
  InMemoryAutonomyConfig,
  InMemoryIntentStore,
  PolicyEngine,
} from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';

const AGENT = '33333333-3333-4333-8333-333333333333';
const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 3000;

function intent(over: { type?: string } = {}): Envelope {
  seq += 1;
  return parseEnvelope({
    id: URN(seq),
    instance: 'acme',
    spec_version: '1',
    schema_version: '1.0.0',
    type: over.type ?? 'intent.email.draft_reply',
    source: 'agent-worker',
    actor: { kind: 'agent', id: AGENT },
    intent_id: URN(seq),
    causation_depth: 0,
    correlation_id: URN(seq + 1000),
    causation_id: URN(seq + 2000),
    idempotency_key: `k-${seq}`,
    ts: '2026-11-30T10:00:00Z',
    taint: { sources: ['human:u1'] },
    payload: { sender_name: 'Asystent', body: 'Treść szkicu' },
  });
}

function setup(cfg: { aiSenderLabel?: boolean } = {}) {
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  const inbox = new FakeInboxSink();
  const intents = new InMemoryIntentStore();
  const autonomy = new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]]));
  const aiLabel = new InMemoryAiLabelSettings(cfg.aiSenderLabel ?? true);
  const engine = new PolicyEngine({ killSwitch, audit, inbox, intents, autonomy, aiLabel });
  return { audit, killSwitch, inbox, intents, engine, aiLabel };
}

// Etapy renderowania szablonu wychodzącego z etykietami AI (art. 50 AI Act).
describe('etykieta AI w szablonach wychodzących (outbound/labeling)', () => {
  it('szkic email zawiera "(AI)" w nadawcy, stopkę i metadane X-AI-Generated: true', async () => {
    const { engine } = setup();
    const d = await engine.decide(intent());
    expect(d.status).toBe('drafted');
    if (d.status !== 'drafted') return;
    const payload = d.draft.payload as Record<string, unknown>;
    expect(String(payload['sender_name'])).toBe(`Asystent${AI_SENDER_SUFFIX}`);
    expect(payload['body']).toBe(`Treść szkicu${AI_FOOTER_TEXT}`);
    expect(String(payload[AI_GENERATED_HEADER])).toBe('true');
  });

  it('wyłączenie ai_sender_label zdejmuje TYLKO etykietę nadawcy, stopka i metadane pozostają', async () => {
    const { engine } = setup({ aiSenderLabel: false });
    const d = await engine.decide(intent());
    expect(d.status).toBe('drafted');
    if (d.status !== 'drafted') return;
    const payload = d.draft.payload as Record<string, unknown>;
    expect(String(payload['sender_name'])).toBe('Asystent');
    expect(payload['body']).toBe(`Treść szkicu${AI_FOOTER_TEXT}`);
    expect(String(payload[AI_GENERATED_HEADER])).toBe('true');
  });

  it('intencje bez pola sender_name dostają stopkę i metadane (etykieta wymaga pola nadawcy)', async () => {
    const { engine } = setup();
    const env = intent({ type: 'intent.task.create' });
    delete (env.payload as Record<string, unknown>)['sender_name'];
    const d = await engine.decide(env);
    expect(d.status).toBe('drafted');
    if (d.status !== 'drafted') return;
    const payload = d.draft.payload as Record<string, unknown>;
    expect(payload['sender_name']).toBeUndefined();
    expect(String(payload['body'])).toContain(AI_FOOTER_TEXT);
    expect(String(payload[AI_GENERATED_HEADER])).toBe('true');
  });

  it('ustawienie ai_sender_label czytane jest per decyzja (zmiana działa bez restartu)', async () => {
    const { engine, aiLabel } = setup();
    const d1 = await engine.decide(intent());
    aiLabel.enabled = false;
    const d2 = await engine.decide(intent());
    expect(d1.status).toBe('drafted');
    expect(d2.status).toBe('drafted');
    if (d1.status !== 'drafted' || d2.status !== 'drafted') return;
    expect(String((d1.draft.payload as Record<string, unknown>)['sender_name'])).toBe(`Asystent${AI_SENDER_SUFFIX}`);
    expect(String((d2.draft.payload as Record<string, unknown>)['sender_name'])).toBe('Asystent');
  });

  it('renderer nie mutuje koperty pierwotnej (etykiety tylko w szkicu, nie w zgłoszeniu agenta)', async () => {
    const { engine } = setup();
    const env = intent();
    await engine.decide(env);
    expect((env.payload as Record<string, unknown>)['sender_name']).toBe('Asystent');
    expect(String((env.payload as Record<string, unknown>)['body'])).toBe('Treść szkicu');
  });
});
