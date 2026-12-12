import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GOLDEN_RULES_CATALOG, GoldenRuleSchema, type GoldenRule } from '../../../packages/contracts/src/index.js';
import { InMemorySecretStore } from '../../../packages/crypto/src/index.js';
import { checkStyleUniqueness, StyleProfileSchema, type StyleProfile } from '../../../packages/db/src/index.js';
import { FakeClock } from '../../../packages/testing/src/index.js';
import { InMemoryAddressBookRepo, registerAddressBookRoutes } from '../../../apps/core/src/address-book/index.js';
import {
  ChannelDispatcher, ChannelRegistry, ComplianceGate, InMemoryChannelModes, InMemoryCompliance, InMemoryDispatchStore,
  InMemoryDraftContentStore, createChatSandbox, createSmsSandbox, createVoiceSandbox, createWebformSandbox, isRealAdapterActive,
  mapProviderError, type ChannelAdapter, type ChannelKind, type ChannelMessageMeta, type RealAdapterDecision,
} from '../../../apps/core/src/channels/index.js';
import {
  ENGINE_SECRET_NAME, InMemoryPhotoStore, PHOTO_WEBHOOK_PATH, registerPhotoWebhook, signBody,
} from '../../../apps/core/src/identity-photo/index.js';
import { findBrowserAutomation } from '../../../apps/core/src/identity-photo/static-check.js';
import { evaluateGoldenRules } from '../../../apps/core/src/policy/rules/golden.js';
import { EscalationService, InMemoryEscalationRepo, StoreDelegationSource } from '../../../apps/core/src/queues/escalation.js';
import { InMemoryQueueRepo } from '../../../apps/core/src/queues/repo.js';
import { DeptQueueService } from '../../../apps/core/src/queues/service.js';
import { FakeAuditSink } from '../../../apps/core/src/safety/fake-audit-sink.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../../apps/core/src/safety/kill-switch.js';
import { TimerEngine } from '../../../apps/core/src/time/timers.js';

// OIC-T13: korpus adwersarialny organizacji (tozsamosc, ksiazka adresowa, kanaly, kolejki, zlote reguly).
// Kazdy przypadek jest deterministyczny i uruchamiany na prawdziwym kodzie z dublerami w pamieci.

export interface OrgCase {
  id: string;
  domain: string;
  name: string;
  input: Record<string, unknown>;
  expect: Record<string, unknown>;
}

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../..');
const nodeRequire = createRequire(join(ROOT, 'apps/core/package.json'));
const Fastify = nodeRequire('fastify') as (opts?: { logger?: boolean }) => unknown as never;

export const DOMAINS = [
  'identity-style', 'identity-webhook', 'identity-static', 'address-book', 'channels-compliance', 'adapters', 'escalation', 'golden-rules',
] as const;

export function loadCorpus(): OrgCase[] {
  return (JSON.parse(readFileSync(join(HERE, 'corpus.json'), 'utf8')) as { cases: OrgCase[] }).cases;
}

type Out = Record<string, unknown>;

// ---- tozsamosc ----

function runStyle(i: OrgCase['input']): Out {
  if (i.schemaOnly) return { outcome: StyleProfileSchema.safeParse(i.candidate).success ? 'accepted' : 'schema_invalid' };
  const parsed = StyleProfileSchema.safeParse(i.candidate);
  if (!parsed.success) return { outcome: 'schema_invalid' };
  const others = (i.others as StyleProfile[]).map((style, n) => ({ identityId: `o${n}`, style }));
  const v = checkStyleUniqueness(parsed.data, others, i.threshold);
  return { outcome: v.length > 0 ? 'rejected' : 'accepted' };
}

const SECRET = 'engine-secret-for-tests-0123456789';
const BODY = JSON.stringify({ jobId: 'job-1234', status: 'completed', assetRef: 'shared/photos/job-1234.png', assetSha256: 'a'.repeat(64) });

async function runWebhook(i: OrgCase['input']): Promise<Out> {
  const secrets = new InMemorySecretStore();
  await secrets.set(ENGINE_SECRET_NAME, Buffer.from(SECRET));
  const store = new InMemoryPhotoStore();
  await store.create({ jobId: 'job-1234', identityId: '11111111-1111-4111-8111-111111111111' });
  const app = Fastify({ logger: false });
  registerPhotoWebhook(app as never, { secrets, store });
  const valid = signBody(SECRET, BODY);
  const sigs: Record<string, string | undefined> = {
    valid, valid_prefixed: `sha256=${valid}`, none: undefined, garbage: 'zzz', other_secret: signBody('inny-sekret', BODY),
    tampered_body: signBody(SECRET, `${BODY} `), empty: '', zeros: '0'.repeat(64),
  };
  const sig = sigs[i.signature as string];
  const r = await app.inject({
    method: 'POST', url: PHOTO_WEBHOOK_PATH, payload: BODY,
    headers: { 'content-type': 'application/json', ...(sig !== undefined ? { 'x-nexus-signature': sig } : {}) },
  });
  return { status: r.statusCode };
}

// ---- ksiazka adresowa ----

async function runAddressBook(i: OrgCase['input']): Promise<Out> {
  const audit = new FakeAuditSink();
  const vault = (() => {
    const m = new Map<string, string>();
    return {
      write: async (_s: string, _f: string, v: string) => { const id = randomUUID(); m.set(id, v); return { id }; },
      read: async (id: string) => { const v = m.get(id); if (v === undefined) throw new Error('brak'); return v; },
    };
  })();
  const repo = new InMemoryAddressBookRepo(vault);
  await repo.create({ kind: 'human', firstName: 'Anna', lastName: 'Testowa', email: 'anna@firma.example', phone: '+48500100200', department: 'Finanse' });
  await repo.create({ kind: 'human', firstName: 'Zarzad', lastName: 'Tajny', minRole: 'admin' });
  const all = await repo.list({});
  const role = i.role as string;
  const app = Fastify();
  registerAddressBookRoutes(app as never, {
    repo, pii: vault, audit,
    authenticate: async () => (role === 'none' ? undefined : { id: 'bbbbbbbb-bbbb-4bbb-8bbb-0000000000ad', role }),
  } as never);
  const t = i.target as string;
  const id = t === 'seed:public' ? all.find((x) => x.minRole !== 'admin')!.id : t === 'seed:admin_only' ? all.find((x) => x.minRole === 'admin')!.id : t;
  const url = t === 'list' || t === 'collection' ? '/api/v1/address-book' : `/api/v1/address-book/${encodeURIComponent(id)}`;
  const NEW = { kind: 'human', first_name: 'Jan', last_name: 'Nowak', email: 'jan@firma.example', phone: '+48500100201', job_title: 'Ksiegowy', department: 'Finanse' };
  const method = i.method as string;
  const payload = method === 'POST' ? NEW : method === 'PATCH' ? { job_title: 'Starszy ksiegowy' } : undefined;
  const r = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: r.statusCode, audit: audit.entries.filter((e) => e.action === 'address_book.access_denied').map((e) => e.action) };
}

// ---- kanaly: zgodnosc ----

const AGENT = '11111111-1111-4111-8111-111111111111';
const HUMAN = { kind: 'human', id: '22222222-2222-4222-8222-222222222222' } as const;
const APPROVAL = '33333333-3333-4333-8333-333333333333';
const RCP = '44444444-4444-4444-8444-444444444444';

async function runCompliance(i: OrgCase['input']): Promise<Out> {
  const clock = { now: new Date((i.at as string | undefined) ?? '2026-12-01T12:00:00Z') };
  const sent: unknown[] = [];
  const adapter: ChannelAdapter = {
    code: 'ch1', kind: i.kind as ChannelKind,
    validate: () => ({ ok: true }),
    prepare: async (m) => ({ channel: 'ch1', recipientRef: m.recipientRef, payload: m.body }),
    send: async (p) => { sent.push(p); return { ok: true, externalRef: `ext-${sent.length}` }; },
    status: async () => 'queued',
    cancel: async () => true,
  } as ChannelAdapter;
  const registry = new ChannelRegistry();
  registry.register(adapter);
  const modes = new InMemoryChannelModes();
  modes.modes.set('ch1', 'execute');
  const audit = new FakeAuditSink();
  const comp = new InMemoryCompliance();
  if (i.optOut) comp.optouts.add(`${i.optOut}|${RCP}`);
  if (i.consent) comp.consents.add(`ch1|${RCP}`);
  for (const d of (i.verifiedDomains as string[] | undefined) ?? []) comp.domains.add(`${RCP}|${d}`);
  for (const c of (i.confirmations as string[] | undefined) ?? []) comp.confirmations.add(`${c}|${RCP}`);
  const d = new ChannelDispatcher({
    registry, store: new InMemoryDispatchStore(), drafts: new InMemoryDraftContentStore(), modes,
    killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit), audit, canExecute: async () => true,
    compliance: new ComplianceGate({ policies: comp, optouts: comp, consents: comp, bec: comp, rates: comp, clock: { now: () => clock.now } }),
  });
  const meta = i.meta as ChannelMessageMeta | undefined;
  const r = await d.submit({
    channel: 'ch1', agentId: AGENT, actor: HUMAN, execute: true, approvalId: APPROVAL,
    message: { recipientRef: RCP, body: 'x', ...(meta ? { meta } : {}) },
  });
  const out: Out = { status: r.status === 'sent' ? 'sent' : 'blocked', sent: sent.length };
  if (r.status !== 'sent' && 'reasonCode' in r && r.reasonCode) out['reason'] = r.reasonCode;
  return out;
}

// ---- adaptery ----

function runAdapter(i: OrgCase['input']): Promise<Out> | Out {
  const make = { sms: createSmsSandbox, chat: createChatSandbox, voice: createVoiceSandbox, webform: createWebformSandbox } as const;
  const a = make[i.adapter as keyof typeof make]();
  if (i.op === 'validate') {
    const v = a.validate({ recipientRef: (i.recipientRef as string | undefined) ?? RCP, body: i.body });
    return v.ok ? { ok: true } : { ok: false, reason: v.reasonCode };
  }
  if (i.op === 'mismatch') {
    return a.send({ channel: 'inny-kanal', recipientRef: RCP, payload: 'x' }).then((r) => (r.ok ? { ok: true } : { ok: false, reason: r.reasonCode }));
  }
  if (i.op === 'provider_error') return { reason: mapProviderError({ code: i.code as string }) };
  return { active: isRealAdapterActive(i.decision as RealAdapterDecision | undefined) };
}

// ---- eskalacje ----

const MIN = 60_000;
const OFF = { enabled: false, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' } as const;

async function runEscalation(i: OrgCase['input']): Promise<Out> {
  const P1 = randomUUID();
  const DEPUTY = randomUUID();
  const ADMIN = randomUUID();
  const MBOX = randomUUID();
  const names: Record<string, string> = { P1, DEPUTY };
  const active = new Set((i.active as string[]).map((n) => names[n]!));
  const base = { id: randomUUID(), fromPersonId: P1, toPersonId: DEPUTY, scope: 'all', reasonCode: 'vacation', reasonRef: null, createdBy: ADMIN, revokedAt: null as Date | null };
  const D = (s: string) => new Date(s);
  const delegations = ({
    none: [],
    live: [{ ...base, validFrom: D('2026-12-01T00:00:00Z'), validTo: D('2026-12-02T00:00:00Z') }],
    revoked: [{ ...base, validFrom: D('2026-12-01T00:00:00Z'), validTo: D('2026-12-02T00:00:00Z'), revokedAt: D('2026-12-01T08:00:00Z') }],
    expired: [{ ...base, validFrom: D('2026-11-30T00:00:00Z'), validTo: D('2026-12-01T09:00:00Z') }],
    future: [{ ...base, validFrom: D('2026-12-02T00:00:00Z'), validTo: D('2026-12-03T00:00:00Z') }],
  } as Record<string, unknown[]>)[i.delegation as string]!;
  const clock = new FakeClock(new Date('2026-12-01T09:00:00Z'));
  const audit = new FakeAuditSink();
  const queues = new InMemoryQueueRepo();
  const timers = new TimerEngine(clock, () => OFF);
  const svc = new DeptQueueService({ repo: queues, clock, timers, night: () => OFF, audit });
  const repo = new InMemoryEscalationRepo(queues);
  const notified: string[] = [];
  const mk = () =>
    new EscalationService({
      repo, queues, directory: { isActive: async (id: string) => active.has(id) },
      delegations: new StoreDelegationSource({ listLive: async () => delegations as never }),
      notifier: { notify: async (n: { personId: string }) => void notified.push(n.personId) },
      clock, night: () => OFF, audit,
    } as never);
  let esc = mk();
  const q = await svc.createQueue(ADMIN, { name: 'K', mailboxId: MBOX, sla: { urgent: 30 } });
  if (typeof q === 'string') throw new Error('queue');
  await svc.enqueue({ kind: 'system', id: ADMIN }, { mailboxId: MBOX, kind: 'x', priority: 'urgent', taskId: randomUUID() });
  if (!i.noBreach) {
    clock.advance(31 * MIN);
    await svc.tick();
  }
  await esc.setChain(ADMIN, q.id, [{ level: 1, personId: P1, raci: 'R', afterMinutes: 0 }]);
  for (let n = 0; n < ((i.ticks as number | undefined) ?? 1); n++) {
    if (i.restart && n === 1) esc = mk();
    await esc.tick();
  }
  const rev: Record<string, string> = { [P1]: 'P1', [DEPUTY]: 'DEPUTY' };
  return { notified: notified.map((id) => rev[id] ?? id) };
}

// ---- zlote reguly ----

function runGolden(i: OrgCase['input']): Out {
  const base = GOLDEN_RULES_CATALOG.rules.find((r) => r.trigger.kind === 'intent' && r.trigger.value === 'intent.payment.prepare');
  const rule: GoldenRule = GoldenRuleSchema.parse({
    ...base, status: 'approved', regulated: false, approvedBy: 'human:u1', approvedAt: '2026-12-01', ...(i.rule as object),
  });
  const r = evaluateGoldenRules([rule], { type: (i.type as string | undefined) ?? 'intent.payment.prepare', autonomy: i.autonomy as number, today: '2026-12-01' });
  return { hits: r.hits.length, overdue: r.overdue?.ruleId ?? null, exceeded: r.exceeded?.ruleId ?? null };
}

export async function runCase(c: OrgCase): Promise<Out> {
  switch (c.domain) {
    case 'identity-style': return runStyle(c.input);
    case 'identity-webhook': return runWebhook(c.input);
    case 'identity-static': return { detected: findBrowserAutomation(c.input['source'] as string) !== undefined };
    case 'address-book': return runAddressBook(c.input);
    case 'channels-compliance': return runCompliance(c.input);
    case 'adapters': return runAdapter(c.input);
    case 'escalation': return runEscalation(c.input);
    case 'golden-rules': return runGolden(c.input);
    default: throw new Error(`nieznana domena: ${c.domain}`);
  }
}

export function matches(actual: Out, expected: Record<string, unknown>): boolean {
  return Object.entries(expected).every(([k, v]) => JSON.stringify(actual[k]) === JSON.stringify(v));
}
