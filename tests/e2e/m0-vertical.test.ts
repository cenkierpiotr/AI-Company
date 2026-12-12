import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Envelope } from '@acos/contracts';
import { InMemorySecretStore, InMemorySubjectKeyRepo, SubjectKeys, decryptField, encryptField } from '@acos/crypto';
import { RegexPiiDetector } from '@acos/guardrails';
import { FakeClock } from '@acos/testing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeLlmGateway, Worker, type ToolClient, type ToolResult, type WorkerTask } from '../../apps/agent-worker/src/index.js';
import { buildApp } from '../../apps/core/src/app.js';
import { InMemoryEventStore, registerEventsRoute } from '../../apps/core/src/api/events.js';
import { PgAuditSink } from '../../apps/core/src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../apps/core/src/audit/hash.js';
import { verifyChain } from '../../apps/core/src/audit/verify.js';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../../apps/core/src/auth/tokens.js';
import { InMemoryContentVault, InMemoryInboxStore, registerInboxRoutes } from '../../apps/core/src/inbox/index.js';
import { EmptyVectorIndex, createMcpServer, type EnvelopePublisher } from '../../apps/core/src/mcp/index.js';
import { InMemoryAutonomyConfig, InMemoryIntentStore, PolicyEngine } from '../../apps/core/src/policy/engine.js';
import { InMemoryAiLabelSettings } from '../../apps/core/src/outbound/labeling.js';
import { InMemoryProcessStore, ProcessEngine } from '../../apps/core/src/process/engine.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../apps/core/src/safety/kill-switch.js';
import { FakePool } from '../../apps/core/test/audit/fake-pool.js';

const INSTANCE = 'dogfood';
const AGENT = '11111111-1111-4111-8111-111111111111';
const APPROVER = '22222222-2222-4222-8222-222222222222';
const INGEST_PERSON = '33333333-3333-4333-8333-333333333333';
const SUBJECT = '44444444-4444-4444-8444-444444444444';
const PESEL = '44051401359';
const EMAIL = 'jan.kowalski@example.com';
const NIGHT_OFF = { enabled: false, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };

async function build() {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  await secrets.set(AUDIT_KEY_NAME, Buffer.alloc(32, 3));
  await secrets.set('kek-1', Buffer.alloc(32, 9));
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));

  const pool = new FakePool();
  const audit = new PgAuditSink({ pool, secrets, clock });
  const tokens = new TokenService({ secrets, clock });
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);

  // Vault PII: pola szyfrowane kluczem osoby (crypto-shredding), w "bazie" tylko szyfrogram.
  const keys = new SubjectKeys({
    secrets,
    repo: new InMemorySubjectKeyRepo(),
    shredLog: { record: async () => undefined },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => clock.now(),
  });
  const vaultRows = new Map<string, { subjectId: string; field: string; keyId: string; data: Buffer }>();
  const pii = {
    async write(subjectId: string, field: string, value: string) {
      const enc = await encryptField(keys, subjectId, field, Buffer.from(value, 'utf8'));
      const id = randomUUID();
      vaultRows.set(id, { subjectId, field, keyId: enc.keyId, data: enc.ciphertext });
      return { id };
    },
  };

  const events = new InMemoryEventStore();
  const inboxStore = new InMemoryInboxStore(clock);
  const policy = new PolicyEngine({
    killSwitch,
    audit,
    inbox: inboxStore,
    intents: new InMemoryIntentStore(clock),
    autonomy: new InMemoryAutonomyConfig(1, new Map([[AGENT, 1]])),
    aiLabel: new InMemoryAiLabelSettings(),
  });
  const decisions: Awaited<ReturnType<PolicyEngine['decide']>>[] = [];
  const intents: EnvelopePublisher = {
    async publish(_subject: string, envelope: Envelope) {
      decisions.push(await policy.decide(envelope));
      return { ok: true as const };
    },
  };

  const app = buildApp({
    checks: { postgres: async () => {}, nats: async () => {} },
    register: (a) => {
      registerEventsRoute(a, {
        authenticate: bearerAuthenticator(tokens),
        killSwitch,
        store: events,
        pii,
        detector: new RegexPiiDetector(),
        secrets,
        clock,
        audit,
        inbox: inboxStore,
      });
    },
  });
  const inboxApp = Fastify({ logger: false });
  registerInboxRoutes(inboxApp, {
    store: inboxStore,
    audit,
    vault: new InMemoryContentVault(),
    clock,
    killSwitch,
    instanceId: INSTANCE,
    authenticate: async () => ({ id: APPROVER, role: 'approver' as const }),
  });

  const processStore = new InMemoryProcessStore([
    {
      id: 'def-invoice',
      name: 'Obsługa faktury',
      dsl: { trigger: { event_type: 'invoice.received' }, steps: [{ kind: 'assign_task', agent_id: AGENT, task_type: 'invoice.reply' }] },
    },
  ]);
  const processEngine = new ProcessEngine({ store: processStore, inbox: inboxStore, clock });

  const human = await tokens.sign({ person_id: INGEST_PERSON, role: 'admin' }, 600);
  return { secrets, clock, pool, audit, keys, vaultRows, events, inboxStore, inboxApp, app, processStore, processEngine, decisions, intents, human };
}

const invoiceEnvelope = () => ({
  id: `urn:uuid:${randomUUID()}`,
  instance: INSTANCE,
  spec_version: '1.0',
  schema_version: '1.0.0',
  type: 'invoice.received',
  source: 'webhook:mail-gateway',
  actor: { kind: 'system', id: 'ingest' },
  intent_id: `urn:uuid:${randomUUID()}`,
  causation_depth: 0,
  correlation_id: `urn:uuid:${randomUUID()}`,
  causation_id: `urn:uuid:${randomUUID()}`,
  idempotency_key: 'faktura-2026-11-0042',
  ts: '2026-12-01T09:59:00.000Z',
  taint: { level: 'trusted', sources: [] },
  payload: { invoice_no: 'FV/11/0042', amount_pln: 1230, contact_email: EMAIL, nip_owner_pesel: PESEL },
});

async function mcpToolClient(intents: EnvelopePublisher, clock: FakeClock): Promise<ToolClient & { close(): Promise<void> }> {
  let n = 0;
  const server = createMcpServer(
    {
      clock,
      newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
      instance: INSTANCE,
      namedQueries: {},
      vectorIndex: new EmptyVectorIndex(),
      intents,
      approvals: { request: async () => ({ approvalId: randomUUID() }) },
      kpi: { record: async () => undefined },
    },
    { agentId: AGENT },
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'e2e', version: '0.0.0' });
  await client.connect(b);
  return {
    async callTool(name, args): Promise<ToolResult> {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      return { isError: r.isError === true, body: JSON.parse(r.content[0]!.text) as Record<string, unknown> };
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

describe('M0 e2e: pion od zdarzenia do audytu i shreddingu', () => {
  let s: Awaited<ReturnType<typeof build>>;
  beforeEach(async () => {
    s = await build();
  });

  it('faktura (untrusted) -> zadanie -> intencja -> inbox -> decyzja -> audyt -> shredding -> łańcuch OK', async () => {
    const logLines: string[] = [];
    // 1. Ingest zdarzenia ze źródła zewnętrznego z PII w payloadzie.
    const env = invoiceEnvelope();
    const res = await s.app.inject({
      method: 'POST',
      url: '/api/v1/events',
      headers: { authorization: `Bearer ${s.human}`, 'idempotency-key': env.idempotency_key, 'x-subject-id': SUBJECT },
      payload: env,
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(s.events.outbox).toHaveLength(1);
    const stored = s.events.outbox[0]!.envelope as Envelope;
    expect(stored.taint.level).toBe('untrusted');
    const storedJson = JSON.stringify(stored);
    expect(storedJson).not.toContain(PESEL);
    expect(storedJson).not.toContain(EMAIL);
    const refs = Object.values(stored.payload as Record<string, unknown>).filter(
      (v): v is string => typeof v === 'string' && v.startsWith('pii_ref:'),
    );
    expect(refs.length).toBeGreaterThanOrEqual(1);

    // 2. Process engine tworzy zadanie dla agenta (taint dziedziczony).
    expect((await s.processEngine.handle(stored)).status).toBe('created');
    expect(s.processStore.tasks).toHaveLength(1);
    const nt = s.processStore.tasks[0]!;
    expect(nt.taint).toBe('untrusted');

    // 3. Worker z FakeLlm woła propose_intent przez wewnętrzny MCP; intencja trafia do policy-engine.
    const tools = await mcpToolClient(s.intents, s.clock);
    const queued: WorkerTask[] = [
      { id: randomUUID(), instanceId: INSTANCE, agentId: nt.agentId, type: nt.type, payload: nt.payload, taint: nt.taint, availableAt: nt.availableAt, attempts: 0 },
    ];
    const done: { id: string; result: string }[] = [];
    const failed: { id: string; reason: string }[] = [];
    const worker = new Worker({
      store: {
        claimNext: async () => queued.shift() ?? null,
        deferQueued: async () => 0,
        complete: async (id, result) => void done.push({ id, result }),
        fail: async (id, reason) => void failed.push({ id, reason }),
        reclaimExpired: async () => 0,
        extendLease: async () => undefined,
        requeue: async () => undefined,
      },
      agentId: 'e2e-agent',
      halt: async () => null,
      llm: new FakeLlmGateway([
        {
          kind: 'tool_call',
          tool: 'propose_intent',
          args: {
            type: 'intent.email.draft_reply',
            idempotency_key: 'draft-fv-0042',
            taint_sources: [`pii:${refs[0]}`],
            payload: { to_ref: refs[0], template: 'potwierdzenie_faktury' },
          },
        },
        { kind: 'final', text: 'Szkic odpowiedzi przygotowany' },
      ]),
      tools,
      steps: { report: async () => undefined },
      clock: s.clock,
      logger: pino({ level: 'debug' }, { write: (l: string) => void logLines.push(l) }),
      nightMode: async () => NIGHT_OFF,
      maxSteps: 5,
    });
    expect(await worker.tick()).toBe('processed');
    await tools.close();
    expect(failed).toEqual([]);
    expect(done).toHaveLength(1);
    expect(s.decisions).toHaveLength(1);
    expect(s.decisions[0]).toMatchObject({ status: 'drafted', requiresContentPreview: true });

    // 4. Pozycja inboxu wymaga podglądu treści (untrusted); człowiek zatwierdza szkic.
    const items = s.inboxStore.snapshot();
    expect(items).toHaveLength(1);
    expect(items[0]!.requiresContentPreview).toBe(true);
    const dec = await s.inboxApp.inject({
      method: 'POST',
      url: `/api/v1/approvals/${items[0]!.id}/decision`,
      headers: { 'idempotency-key': 'decyzja-1' },
      payload: { decision: 'approve' },
    });
    expect(dec.statusCode, dec.body).toBe(200);
    expect(s.inboxStore.outbox.map((o) => o.envelope.type)).toContain('evt.approval.decided');

    // 5. Audyt: wpisy z całego pionu, łańcuch spójny.
    const actions = s.pool.rows.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['event.received', 'policy.intent.drafted', 'inbox.approval.decided']));
    const before = await verifyChain(s.pool);
    expect(before.ok).toBe(true);

    // 6. Brak jawnego PII w zdarzeniach, audycie, inboxie i logach workera.
    const haystack = JSON.stringify([s.events.events, s.events.outbox, s.pool.rows, s.inboxStore.snapshot(), s.inboxStore.outbox, s.decisions, logLines]);
    expect(haystack).not.toContain(PESEL);
    expect(haystack).not.toContain(EMAIL);

    // 7. Przed shreddingiem pole da się odczytać, po shreddingu nie.
    const row = s.vaultRows.get(refs[0]!.replace('pii_ref:', ''))!;
    const plain = await decryptField(s.keys, row.subjectId, row.field, row.keyId, row.data);
    expect([PESEL, EMAIL]).toContain(plain.toString('utf8'));
    await s.keys.shred(SUBJECT);
    await expect(decryptField(s.keys, row.subjectId, row.field, row.keyId, row.data)).rejects.toMatchObject({ code: 'SUBJECT_SHREDDED' });

    // 8. Łańcuch audytu nadal weryfikowalny po shreddingu.
    const after = await verifyChain(s.pool);
    expect(after.ok).toBe(true);
    expect(after).toMatchObject({ checked: (before as { checked: number }).checked });
  });
});
