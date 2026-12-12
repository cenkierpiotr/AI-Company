import type { AuditSink, Clock, GoldenRule, GoldenRulesApproval } from '@acos/contracts';
import { GOLDEN_RULES_APPROVALS, GOLDEN_RULES_CATALOG } from '@acos/contracts';
import type { Pool } from 'pg';
import type { SecretStore } from '@acos/crypto';
import type { FastifyRequest } from 'fastify';
import { canonicalActorId, type Identity } from './auth/tokens.js';
import type { InboxIdentity } from './inbox/routes.js';
import type { CounterStore, Queryable } from './safety/counter-store.js';
import { RateLimitedMailTransport, mailMaxPerMinFromEnv } from './outbound/send-limit.js';
import type { KillSwitchService } from './safety/kill-switch.js';
import { InternalCommService, PgIncidentSink, PgInternalCommStore, InternalSendRouter, type AcceptedMessage, type AlertSink } from './internal-comm/index.js';
import { ApprovalCodeService, ChatOpsApproval, PgCodeStore, PgCredentialStore, PgSubscriptionStore, PushNotifier, WebAuthnVerifier, type PushSender } from './chatops/index.js';
import { HandoverService, PgCaseHistory, PgHandoverRepo, PgPeopleDirectory, type HandoverNotifier } from './handover/index.js';
import type { InboxStore } from './inbox/store.js';
import { NotificationDispatcher, NotificationReleaseLoop, PgNotificationPrefs, PgNotificationQueue } from './notify/index.js';
import { createMailModels } from './mail/models.js';
import { MailSender } from './outbound/mail-content.js';
import { createMailTransport, mailConfigFromEnv, type MailConfig, type SmtpClient } from './mail/transport.js';
import { PgVendorRegistry } from './mail/vendor-registry.js';
import { screenInboundMail, type BecScreenResult } from './mail/bec-quarantine.js';
import type { InboundMail } from './mail/bec-guard.js';
import { QuarantinePipeline, type QuarantineDeps } from './quarantine/pipeline.js';
import { PgAiLabelSettings } from './outbound/labeling.js';
import { PgBrandRepo, RepoBrandContextProvider } from './brand/index.js';
import { IntentConsumer, type IntentLogger, type IntentSource } from './policy/intent-consumer.js';
import { PgAutonomyConfig, PgIntentStore, PolicyEngine, type InboxSink, type PolicyEngineDeps } from './policy/engine.js';
import type { ApprovalResolver } from './policy/approval-service.js';
import { GoldenChangeService, PgGoldenChangeStore } from './policy/golden-change/index.js';
import { PgPurger, PgRetentionStore, RetentionJob } from './compliance/index.js';
import { EMPTY_CATALOG, type McpCatalog } from './mcp/pruning.js';
import { PgSkillRegistryStore, SkillRegistry } from './skills/registry.js';
import type { NightModeSettings } from './settings/night-mode.js';

// Tylko ludzie z rola (Bearer dla agentow odpada); id = konto, a gdy brak, osoba.
export function humanAuthenticator(
  authenticate: (req: FastifyRequest) => Promise<Identity | undefined>,
): (req: FastifyRequest) => Promise<InboxIdentity | undefined> {
  return async (req) => {
    const id = await authenticate(req);
    if (id?.kind !== 'human') return undefined;
    return { id: canonicalActorId(id), role: id.role };
  };
}

export interface PolicyEngineWiring {
  db: Queryable;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  inbox: InboxSink;
  // OIC-T12: efektywny katalog złotych reguł (zatwierdzone zmiany nadpisują katalog z repozytorium).
  goldenRules?: () => readonly GoldenRule[];
  goldenApprovals?: () => readonly GoldenRulesApproval[];
  clock?: Clock;
  // ADR-0025: polityki akceptacji (brak = zachowanie sprzed polityk).
  approvals?: ApprovalResolver;
  onAutoApproved?: PolicyEngineDeps['onAutoApproved'];
}

// Produkcyjny PolicyEngine: intencje i autonomia w Postgresie, etykieta AI z instance_settings.
export function createPolicyEngine(w: PolicyEngineWiring): PolicyEngine {
  return new PolicyEngine({
    killSwitch: w.killSwitch,
    audit: w.audit,
    inbox: w.inbox,
    intents: new PgIntentStore(w.db),
    autonomy: new PgAutonomyConfig(w.db),
    aiLabel: new PgAiLabelSettings(w.db),
    brand: new RepoBrandContextProvider(new PgBrandRepo(w.db)),
    ...(w.goldenRules ? { goldenRules: w.goldenRules, goldenApprovals: w.goldenApprovals ?? (() => GOLDEN_RULES_APPROVALS) } : {}),
    ...(w.clock ? { clock: w.clock } : {}),
    ...(w.approvals ? { approvals: w.approvals } : {}),
    ...(w.onAutoApproved ? { onAutoApproved: w.onAutoApproved } : {}),
  });
}

export interface GoldenChangeWiring {
  // PgGoldenChangeStore decyduje w transakcji, więc potrzebuje poola (connect), nie tylko Queryable.
  pool: Pool;
  audit: AuditSink;
  clock: Clock;
}

// OIC-T12: serwis przepływu zmiany złotej reguły. Katalog bazowy pochodzi z repozytorium (wersja zatwierdzona
// przez prawnika), a zatwierdzone zmiany człowieka nadpisują reguły wg id w pamięciowym cache'u.
export function createGoldenChangeService(w: GoldenChangeWiring): GoldenChangeService {
  return new GoldenChangeService({
    store: new PgGoldenChangeStore(w.pool),
    audit: w.audit,
    clock: w.clock,
    baseCatalog: GOLDEN_RULES_CATALOG.rules,
  });
}

// Klucz instance_settings dla limitu glebokosci lancucha przyczynowego (M2-T05).
export const MAX_CAUSATION_DEPTH_KEY = 'max_causation_depth';

export async function readMaxCausationDepth(db: Queryable): Promise<number | null> {
  const { rows } = await db.query('SELECT value FROM instance_settings WHERE key = $1', [MAX_CAUSATION_DEPTH_KEY]);
  const v: unknown = rows[0]?.['value'];
  return typeof v === 'number' ? v : null;
}

export interface InternalCommWiring {
  db: Queryable;
  audit: AuditSink;
  clock: Clock;
  alerts: AlertSink;
  publish?: (m: AcceptedMessage) => Promise<void>;
  // Domyslnie czytane z instance_settings (max_causation_depth); brak = twardy sufit MAX_DEPTH.
  maxCausationDepth?: () => Promise<number | null>;
}

// Routing intent.internal.send do komunikacji wewnetrznej, pozostale intencje do silnika polityk.
export function createInternalSendRouter(w: InternalCommWiring, engine: PolicyEngine): InternalSendRouter {
  const store = new PgInternalCommStore(w.db);
  const comm = new InternalCommService({
    store,
    audit: w.audit,
    incidents: new PgIncidentSink(w.db),
    alerts: w.alerts,
    clock: w.clock,
    maxDepthSetting: w.maxCausationDepth ?? (() => readMaxCausationDepth(w.db)),
    ...(w.publish ? { publish: w.publish } : {}),
  });
  return new InternalSendRouter({ engine, comm, store });

}

export interface IntentConsumerWiring extends InternalCommWiring {
  source: IntentSource;
  logger: IntentLogger;
  engine: PolicyEngine;
}

// Konsument intent.*: jedyna sciezka od intencji agenta do decyzji; zero publikacji cmd.* (te produkuje tylko policy-engine).
export function createIntentConsumer(w: IntentConsumerWiring): IntentConsumer {
  const { source, logger, engine, ...comm } = w;
  return new IntentConsumer({ source, logger, engine: createInternalSendRouter(comm, engine) });
}

// M2-T07/T09: powiadomienia, ChatOps i handover. Dopiete addytywnie; push i WebAuthn wlaczane tylko przy pelnej konfiguracji.
export function personAuthenticator(
  authenticate: (req: FastifyRequest) => Promise<Identity | undefined>,
): (req: FastifyRequest) => Promise<{ personId: string; role: string; kind: 'human' } | undefined> {
  return async (req) => {
    const id = await authenticate(req);
    return id?.kind === 'human' ? { personId: id.personId, role: id.role, kind: 'human' } : undefined;
  };
}

export interface NotificationWiring {
  db: Queryable;
  clock: Clock;
  push?: PushSender;
}

export function createNotifications(w: NotificationWiring): { dispatcher: NotificationDispatcher; subs: PgSubscriptionStore } {
  const subs = new PgSubscriptionStore(w.db);
  const pusher = w.push ? new PushNotifier({ subs, sender: w.push }) : undefined;
  const dispatcher = new NotificationDispatcher({
    clock: w.clock,
    queue: new PgNotificationQueue(w.db),
    prefs: new PgNotificationPrefs(w.db),
    deliver: async (personId, n) => {
      if (pusher) await pusher.deliver(personId, n);
    },
  });
  return { dispatcher, subs };
}

export interface ChatOpsWiring {
  db: Queryable;
  clock: Clock;
  inbox: InboxStore;
  secrets: SecretStore;
  rpId?: string;
  origin?: string;
  amountThresholdMinor: number;
  instanceId: string;
}

/** Zwraca undefined, gdy brak pieprzu kodow (sekret `chatops_code_pepper`): ChatOps jest wtedy wylaczony. */
export async function createChatOps(w: ChatOpsWiring): Promise<{ approval: ChatOpsApproval; webauthn?: WebAuthnVerifier } | undefined> {
  if (!(await w.secrets.has('chatops_code_pepper'))) return undefined;
  const pepper = (await w.secrets.get('chatops_code_pepper')).toString('utf8').trim();
  const webauthn =
    w.rpId && w.origin ? new WebAuthnVerifier({ store: new PgCredentialStore(w.db), rpId: w.rpId, origin: w.origin }) : undefined;
  const approval = new ChatOpsApproval({
    clock: w.clock,
    inbox: w.inbox,
    codes: new ApprovalCodeService({ clock: w.clock, store: new PgCodeStore(w.db), pepper }),
    // Bez WebAuthn drugi czynnik zawsze odrzuca: pozycje wymagajace go nie przejda (fail closed).
    secondFactor: webauthn ?? { verify: async () => false },
    amountThresholdMinor: w.amountThresholdMinor,
    instanceId: w.instanceId,
  });
  return { approval, ...(webauthn ? { webauthn } : {}) };
}

export interface HandoverWiring {
  db: Queryable;
  audit: AuditSink;
  clock: Clock;
  notifier: HandoverNotifier;
}

export function createHandoverService(w: HandoverWiring): HandoverService {
  return new HandoverService({
    repo: new PgHandoverRepo(w.db),
    people: new PgPeopleDirectory(w.db),
    history: new PgCaseHistory(w.db),
    audit: w.audit,
    clock: w.clock,
    notifier: w.notifier,
  });
}

export interface RetentionJobWiring {
  db: Queryable;
  audit: AuditSink;
  clock: Clock;
  shred: (subjectId: string) => Promise<void>;
  settings: () => Promise<NightModeSettings>;
  onError?: (e: unknown) => void;
}

// Dzienny job retencji (okno 07:00-18:00 Europe/Warsaw, poza cisza nocna), kazde czyszczenie audytowane.
export function createRetentionJob(w: RetentionJobWiring): RetentionJob {
  return new RetentionJob({
    clock: w.clock,
    db: w.db,
    store: new PgRetentionStore(w.db),
    purger: new PgPurger({ db: w.db, audit: w.audit, clock: w.clock, shred: w.shred }),
    settings: w.settings,
    ...(w.onError ? { onError: w.onError } : {}),
  });
}

export interface McpAccessWiring {
  db: Queryable;
  clock: Clock;
  /** Wersjonowany katalog zasobow/promptow; domyslnie pusty (fail closed: nic nie jest wystawiane). */
  catalog?: McpCatalog;
}

// M2-H1: filtr narzedzi wewnetrznego MCP w produkcji. SkillRegistry (Postgres) jest ToolAccessSource:
// dostep agenta = suma manifestow jego aktywnych skilli z waznym review_by, odpytywana przy kazdym zadaniu.
// Zwrocone pola trafiaja 1:1 do McpHttpOptions (access, catalog). MAJOR bez zgody (nie ma tu sciezki instalacji).
export function createMcpAccess(w: McpAccessWiring): { access: SkillRegistry; catalog: McpCatalog } {
  const access = new SkillRegistry(new PgSkillRegistryStore(w.db), { clock: w.clock, majorMigrationConsent: async () => false });
  return { access, catalog: w.catalog ?? EMPTY_CATALOG };
}

// M2-H2: petla zwalniania kolejki powiadomien (okno dzienne 07:00-18:30), start/stop po stronie wywolujacego.
export function createNotificationReleaseLoop(w: { clock: Clock; dispatcher: Pick<NotificationDispatcher, 'releaseDue'>; onError?: (e: unknown) => void }): NotificationReleaseLoop {
  return new NotificationReleaseLoop({ clock: w.clock, dispatcher: w.dispatcher, ...(w.onError ? { onError: w.onError } : {}) });
}

export interface MailScreeningWiring {
  db: Queryable;
  audit: AuditSink;
  pipelineDeps: QuarantineDeps;
  ownDomains: readonly string[];
  executives: readonly string[];
  /** UUID aktora systemowego dla audytu. */
  actorId: string;
}

// M2-H2: jedyna droga poczty przychodzacej do kwarantanny LLM: najpierw anty-BEC (rejestr dostawcow z Postgresa).
export function createMailScreening(w: MailScreeningWiring): (mail: InboundMail, correlationId: string) => Promise<BecScreenResult> {
  const deps = {
    registry: new PgVendorRegistry(w.db),
    pipeline: new QuarantinePipeline(w.pipelineDeps),
    audit: w.audit,
    ownDomains: w.ownDomains,
    executives: w.executives,
    actorId: w.actorId,
  };
  return (mail, correlationId) => screenInboundMail(mail, correlationId, deps);
}

// M2-H3: modele kwarantanny poczty (deterministyczne, bez narzedzi) zamiast stubow odrzucajacych wszystko.
export { createMailModels };

// M2-H3: nadawca poczty wychodzacej. Domyslnie tryb draft (bez wysylki); smtp tylko z MAIL_MODE=smtp i pelna konfiguracja env.
// W3: z podanym `counters` (produkcja: Postgres) obowiazuje limit ACOS_MAIL_MAX_PER_MIN (domyslnie 50/min, spec 6.2).
export function createMailSender(env: Record<string, string | undefined>, makeClient: (c: MailConfig) => SmtpClient, counters?: CounterStore): { sender: MailSender; mode: MailConfig['mode'] } {
  const cfg = mailConfigFromEnv(env);
  const smtpReady = cfg.mode === 'smtp' && cfg.host !== '' && cfg.from !== '';
  const base = createMailTransport(cfg, makeClient);
  const transport = counters ? new RateLimitedMailTransport(base, counters, mailMaxPerMinFromEnv(env)) : base;
  return { sender: new MailSender(transport), mode: smtpReady ? 'smtp' : 'draft' };
}
