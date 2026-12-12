import { parseEnvelope, type Envelope } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { FakeInboxSink, InMemoryAutonomyConfig, InMemoryIntentStore, PolicyEngine } from '../../src/policy/engine.js';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { InMemoryApprovalPolicyStore } from '../../src/policy/approval-policy-store.js';
import { StoreApprovalResolver } from '../../src/policy/approval-service.js';
import { ApprovalPolicyAdmin, CONSENT_TEXT_VERSION } from '../../src/policy/approval-policy-admin.js';

const AGENT = '11111111-1111-4111-8111-111111111111';
const ADMIN = { id: '22222222-2222-4222-8222-222222222222', role: 'admin' as const };
const URN = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let seq = 900;

function intent(type: string, payload: Record<string, unknown> = { subject: 'x' }): Envelope {
  seq += 1;
  return parseEnvelope({
    id: URN(seq), instance: 'acme', spec_version: '1', schema_version: '1.0.0', type,
    source: 'agent-worker', actor: { kind: 'agent', id: AGENT }, intent_id: URN(seq), causation_depth: 0,
    correlation_id: URN(seq + 1000), causation_id: URN(seq + 2000), idempotency_key: `ap-${seq}`,
    ts: '2026-12-10T10:00:00Z', taint: { sources: [] }, payload,
  });
}

function setup(fallback: 'auto' | 'require_approval') {
  const audit = new FakeAuditSink();
  const store = new InMemoryApprovalPolicyStore();
  store.fallback = fallback;
  const inbox = new FakeInboxSink();
  const intents = new InMemoryIntentStore();
  const engine = new PolicyEngine({
    killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit),
    audit, inbox, intents,
    autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])),
    aiLabel: new InMemoryAiLabelSettings(),
    approvals: new StoreApprovalResolver(store),
  });
  return { engine, store, inbox, intents, audit, admin: new ApprovalPolicyAdmin(store, audit) };
}

describe('PolicyEngine + polityki akceptacji', () => {
  it('nowa instancja (auto): rutynowa akcja przechodzi bez człowieka, ślad w audycie i dzienniku', async () => {
    const s = setup('auto');
    const d = await s.engine.decide(intent('intent.email.draft_reply'));
    expect(d.status).toBe('auto_approved');
    expect(s.inbox.items).toHaveLength(0);
    expect(s.store.autoActions).toHaveLength(1);
    expect([...s.intents.records.values()][0]?.status).toBe('auto_approved');
    expect(s.audit.entries.some((e) => e.action === 'policy.intent.auto_approved')).toBe(true);
  });

  it('zmigrowana instancja (require_approval): zachowanie dotychczasowe, szkic do skrzynki', async () => {
    const s = setup('require_approval');
    const d = await s.engine.decide(intent('intent.email.draft_reply'));
    expect(d.status).toBe('drafted');
    expect(s.inbox.items).toHaveLength(1);
    expect(s.store.autoActions).toHaveLength(0);
  });

  it('płatność w trybie auto bez zgody właściciela: podłoga wymusza akceptację', async () => {
    const s = setup('auto');
    const d = await s.engine.decide(intent('intent.payment.prepare', { amount_minor: 100 }));
    expect(d.status).toBe('drafted');
    expect(d.status === 'drafted' && d.rule).toContain('floor.');
  });

  it('płatność po jawnym potwierdzeniu i polityce auto przechodzi, limit dobowy kwoty ją zatrzymuje', async () => {
    const s = setup('auto');
    await s.admin.grantConsent(ADMIN, 'payment', true, CONSENT_TEXT_VERSION, null, 'test zgody');
    const set = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'payment', mode: 'auto' }, 'test');
    expect(set.ok).toBe(true);
    await s.admin.saveLimit(ADMIN, { category: 'payment', max_amount_per_day_minor: 1000 });
    expect((await s.engine.decide(intent('intent.payment.prepare', { amount_minor: 600 }))).status).toBe('auto_approved');
    // Dzielenie na części: suma dnia 1200 > 1000, druga część wymaga człowieka.
    expect((await s.engine.decide(intent('intent.payment.prepare', { amount_minor: 600 }))).status).toBe('drafted');
  });

  it('usuwanie danych: nawet polityka auto nie odblokowuje (twarda podłoga)', async () => {
    const s = setup('auto');
    const bad = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'data_deletion', mode: 'auto' }, 'próba');
    expect(bad.ok).toBe(false);
  });

  it('auto bez potwierdzenia dla płatności jest odrzucane przy zapisie polityki', async () => {
    const s = setup('auto');
    const r = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'payment', mode: 'auto' }, 'próba');
    expect(r.ok).toBe(false);
  });

  it('preset Pełna swoboda: płatności i podatki zostają na akceptacji bez zgody', async () => {
    const s = setup('auto');
    expect((await s.admin.applyPreset(ADMIN, 'full_freedom', 'start')).ok).toBe(true);
    expect((await s.engine.decide(intent('intent.payment.prepare', { amount_minor: 1 }))).status).toBe('drafted');
    expect((await s.engine.decide(intent('intent.email.draft_reply'))).status).toBe('auto_approved');
  });

  it('wyłącznik awaryjny funkcji przywraca akceptację wszystkiego', async () => {
    const s = setup('auto');
    s.store.enforcement = false;
    expect((await s.engine.decide(intent('intent.email.draft_reply'))).status).toBe('drafted');
  });

  it('historia wersji i przywrócenie tworzą nową wersję', async () => {
    const s = setup('auto');
    const a = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'publication', mode: 'auto' }, 'powod v1');
    const b = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'publication', mode: 'require_approval' }, 'powod v2');
    if (!a.ok || !b.ok) throw new Error('setup');
    const r = await s.admin.restore(ADMIN, a.value.id, 1, 'powrót');
    expect(r.ok && r.value.version).toBe(3);
    expect(r.ok && r.value.mode).toBe('auto');
  });

  it('konflikt wersji (optymistyczna kontrola)', async () => {
    const s = setup('auto');
    await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'publication', mode: 'auto' }, 'powod v1');
    const r = await s.admin.setPolicy(ADMIN, { scope: 'category', category: 'publication', mode: 'auto_notify' }, 'powod v2', 7);
    expect(r.ok).toBe(false);
  });
});
