import { parseEnvelope, type AuditEntry, type AuditSink } from '@acos/contracts';
import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { validateMeta } from '../../src/audit/meta.js';
import { InMemoryAiLabelSettings } from '../../src/outbound/labeling.js';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes } from '../../src/inbox/index.js';
import { OutboxRelay } from '../../src/outbox/relay.js';
import {
  FakeInboxSink,
  InMemoryAutonomyConfig,
  InMemoryIntentStore,
  PolicyEngine,
} from '../../src/policy/engine.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakePool } from '../audit/fake-pool.js';
import { MemoryOutboxStore } from '../outbox/memory-store.js';

// Sink odtwarzający rygor produkcyjnego PgAuditSink (allowlista meta), bez bazy.
class ValidatingAudit implements AuditSink {
  entries: AuditEntry[] = [];
  async append(e: AuditEntry): Promise<void> {
    validateMeta(e.meta);
    this.entries.push(e);
  }
}

describe('review: meta audytu emitowane przez kod produkcyjny przechodzi allowlistę', () => {
  it('relay: dead-letter nie wywraca się na kluczu outbox_id', async () => {
    const store = new MemoryOutboxStore();
    const audit = new ValidatingAudit();
    const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
    const relay = new OutboxRelay({
      store,
      audit,
      clock,
      maxAttempts: 1,
      publish: async (subject) => {
        if (subject !== 'dlq.outbox') throw new TypeError('boom');
      },
    });
    store.add('r1', 'evt.a.b', {
      id: 'urn:uuid:00000000-0000-4000-8000-000000000001',
      actor: { kind: 'system', id: 'core' },
      idempotency_key: 'k',
    });
    await expect(relay.runOnce()).resolves.toMatchObject({ dead: 1 });
    expect(audit.entries).toHaveLength(1);
  });

  it('kill-switch: audyt przechodzi allowlistę, a wolny tekst powodu nie trafia do meta', async () => {
    const audit = new ValidatingAudit();
    const svc = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
    const actor = { kind: 'human' as const, id: randomUUID() };
    const reason = 'klient Jan Kowalski jan@example.com zgłosił skargę';
    await svc.engage({ scope: 'agent', targetId: randomUUID() }, actor, reason);
    await svc.disengage({ scope: 'global' }, actor, reason);
    expect(audit.entries).toHaveLength(2);
    expect(JSON.stringify(audit.entries.map((e) => e.meta))).not.toContain('jan@example.com');
  });
});

describe('review: wartości meta nie niosą wolnego tekstu ani PII', () => {
  it('odrzuca adres e-mail i tekst ze spacjami w wartości dozwolonego klucza', () => {
    expect(() => validateMeta({ subject_id: 'jan@example.com' })).toThrow(/@|wolny tekst/);
    expect(() => validateMeta({ result: 'Jan Kowalski' })).toThrow(/wolny tekst|spacj/);
  });
  it('przyjmuje identyfikatory, kody i tematy', () => {
    expect(validateMeta({ subject: 'evt.a.b', rule: 'l1.draft', target_id: randomUUID() })).toBeTruthy();
  });
});

describe('review: policy-engine nie zostawia intencji w stanie proposed po awarii', () => {
  it('awaria audytu po insertProposed oznacza intencję jako rejected', async () => {
    const agent = '11111111-1111-4111-8111-111111111111';
    let fail = true;
    const audit: AuditSink = {
      append: async () => {
        if (fail) {
          fail = false;
          throw new Error('audyt niedostępny');
        }
      },
    };
    const intents = new InMemoryIntentStore();
    const engine = new PolicyEngine({
      killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), new ValidatingAudit()),
      audit,
      inbox: new FakeInboxSink(),
      intents,
      autonomy: new InMemoryAutonomyConfig(1, new Map([[agent, 1]])),
      aiLabel: new InMemoryAiLabelSettings(),
    });
    const urn = (n: number) => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const env = parseEnvelope({
      id: urn(1), instance: 'a', spec_version: '1', schema_version: '1.0.0',
      type: 'intent.email.draft_reply', source: 'agent-worker', actor: { kind: 'agent', id: agent },
      intent_id: urn(1), causation_depth: 0, correlation_id: urn(2), causation_id: urn(3),
      idempotency_key: 'k', ts: '2026-11-30T10:00:00Z', taint: { sources: ['human:u1'] }, payload: {},
    });
    await expect(engine.decide(env)).rejects.toThrow('audyt');
    expect([...intents.records.values()].map((r) => r.status)).toEqual(['rejected']);
  });
});

describe('review: audyt w transakcji wywołującego', () => {
  it('append z opts.tx używa przekazanego klienta i nie otwiera własnej transakcji', async () => {
    const pool = new FakePool();
    const secrets = new InMemorySecretStore();
    await secrets.set(AUDIT_KEY_NAME, Buffer.alloc(32, 7));
    const sink = new PgAuditSink({ pool, secrets, clock: new FakeClock(new Date('2026-11-30T10:00:00Z')) });
    const calls: string[] = [];
    const tx = {
      release: () => undefined,
      query: async (text: string) => {
        calls.push(text.split(/\s+/)[0]!);
        if (text.includes('FROM audit_head')) return { rows: [{ last_hash: '0'.repeat(64), seq: 0 }] };
        return { rows: [] };
      },
    };
    let connected = false;
    pool.connect = async () => {
      connected = true;
      throw new Error('nie wolno otwierać nowego połączenia');
    };
    await sink.append({ actor: { kind: 'system', id: randomUUID() }, action: 'x.y', meta: { rule: 'r' } }, { tx });
    expect(connected).toBe(false);
    expect(calls).not.toContain('BEGIN');
    expect(calls).not.toContain('COMMIT');
    expect(calls).toContain('INSERT');
  });
});

describe('review: inbox, kill-switch globalny ma pierwszeństwo także bez agent_id', () => {
  it('decyzja dla pozycji bez agenta jest blokowana przez globalny kill-switch', async () => {
    const clock = { now: () => new Date('2026-11-30T10:00:00Z'), nowMs: () => Date.parse('2026-11-30T10:00:00Z') };
    const store = new InMemoryInboxStore(clock);
    const audit = new ValidatingAudit();
    const ks = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
    const approver = { id: randomUUID(), role: 'approver' as const };
    const app = Fastify({ logger: false });
    registerInboxRoutes(app, {
      store, audit, vault: new InMemoryContentVault(), clock, killSwitch: ks, instanceId: 'i',
      authenticate: async () => approver,
    });
    await store.enqueue({ intentId: randomUUID(), agentId: '', type: 'intent.crm.x', requiresContentPreview: false });
    const item = store.snapshot()[0]!;
    await ks.engage({ scope: 'global' }, { kind: 'human', id: approver.id }, 'awaria');
    const res = await app.inject({
      method: 'POST', url: `/api/v1/approvals/${item.id}/decision`,
      headers: { 'idempotency-key': randomUUID() }, payload: { decision: 'approve' },
    });
    expect(res.statusCode).toBe(403);
  });
});
