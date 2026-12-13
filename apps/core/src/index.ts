import { EVT_INTERNAL_MESSAGE, SystemClock } from '@acos/contracts';
import { SubjectKeys, SopsAgeSecretStore, type SecretStore } from '@acos/crypto';
import { ensureAuditKey, ensureKek, ensureSecretKey } from './audit/ensure-key.js';
import { AgentIdentityRepo, PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, SERVICE_MANIFEST_NAME, createClient } from '@acos/db';
import { HardenedPiiDetector, RegexPiiDetector } from '@acos/guardrails';
import { connect } from 'nats';
import pg from 'pg';
import {
  registerEventsRoute,
  PgEventStore,
  registerVerifyChainRoute,
  registerEventsStreamRoute,
  taskViewPolicy,
  registerSystemStateRoute,
  NatsStepSource,
} from './api/index.js';
import { buildApp, parseTrustProxy } from './app.js';
import { AdsSpendGuard, adsBreakerConfigFromEnv } from './marketing/ads-breaker.js';
import { loggerFromEnv } from './logging/logger.js';
import { parseCorsOrigins, rateLimitFromEnv } from './http/security.js';
import { initTelemetry } from './telemetry/tracing.js';
import { PgTaskOwnership } from './mcp/task-ownership.js';
import { randomUUID } from 'node:crypto';
import { AuditKpiSink, NatsEnvelopePublisher, PgApprovalPort } from './mcp/prod-ports.js';
import { PgTaintLedgerStore } from './mcp/taint-ledger-pg.js';
import { EmptyVectorIndex } from './mcp/tools.js';
import { TaskStepReporter } from './mcp/steps.js';
import { registerWorkerRoutes, withServicePoolCard } from './mcp/worker-routes.js';
import { initRefHashKey, parseRefHashKey } from './audit/meta.js';
import { AnchorService, FileWormStore } from './audit/anchor.js';
import { PgAuditSink } from './audit/append.js';
import { resolveWormConfig } from './audit/worm-config.js';
import { PgAiLabelSettings } from './outbound/labeling.js';
import { registerAiLabelRoute } from './outbound/routes.js';
import { parseNightMode } from './settings/night-mode.js';
import { FeatureSettingsService } from './settings/feature-service.js';
import { PgFeatureStore } from './settings/feature-store.js';
import { registerFeatureSettingsRoutes } from './settings/feature-routes.js';
import {
  API_TOKEN_KEY_NAME,
  PgAccountStore,
  PgSessionStore,
  SessionService,
  TokenService,
  bearerAuthenticator,
  canonicalActorId,
  createAuthenticator,
  registerAuthRoutes,
} from './auth/index.js';
import { createChatOps, createMcpAccess, createIntentConsumer, createGoldenChangeService, createHandoverService, createMailModels, createMailScreening, createMailSender, createNotificationReleaseLoop, createNotifications, createPolicyEngine, createRetentionJob, humanAuthenticator, personAuthenticator } from './compose.js';
import { InMemoryInboxStore, PgInboxStore, registerInboxRoutes, type InboxStore } from './inbox/index.js';
import { VapidPushSender, registerChatOpsRoutes, type WebPushClient } from './chatops/index.js';
import { PgBatchRuleStore, PgEditFreeRateReader, registerBatchRoutes } from './inbox/index.js';
import { registerHandoverRoutes } from './handover/index.js';
import { createNatsIntentSource } from './policy/intent-consumer.js';
import { trustProxyWarnings } from './http/trust-proxy-advice.js';
import { startIntentDlq } from './policy/intent-dlq-wire.js';
import { PgApprovalPolicyStore } from './policy/approval-policy-store.js';
import { StoreApprovalResolver } from './policy/approval-service.js';
import { ApprovalPolicyAdmin } from './policy/approval-policy-admin.js';
import { registerApprovalPolicyRoutes } from './policy/approval-routes.js';
import { registerGoldenChangeRoutes } from './policy/golden-change/index.js';
import {
  DelegationService,
  PgDelegationStore,
  PgOrgRepo,
  registerDelegationAdminRoutes,
  registerOrgAdminRoutes,
} from './org/index.js';
import { NotifyAlertSink } from './internal-comm/index.js';
import type { NotificationDispatcher } from './notify/index.js';
import { PgPermissionSource, PgTeamRepo, registerTeamRoutes } from './teams/index.js';
import { PgProfileVersionStore, registerProfileVersionRoutes } from './agent-identity/index.js';
import { PgCanvasStore, PiiVaultCanvasContent, registerCanvasRoutes } from './canvas/index.js';
import {
  createDocumentBlobAdapter, DocumentService, DocumentSigner, PgDocumentRepo, type PeopleLookup, PgNumberAllocator, registerDocumentRoutes,
} from './documents/index.js';
import { LetterGenerator } from './letters/index.js';
import { createDefaultChannelRegistry } from './channels/default-registry.js';
import { registerTelephonyProduction } from './channels/telephony/wire.js';
import { PgAddressBookRepo, registerAddressBookRoutes } from './address-book/index.js';
import { FsPhotoAssetReader, PgPhotoStore, registerPhotoServe, registerPhotoWebhook } from './identity-photo/index.js';
import { MailboxService, PgMailboxStore, registerMailboxRoutes } from './mailboxes/index.js';
import { DeptQueueService, EscalationService, PgEscalationRepo, PgQueueRepo, StoreDelegationSource, registerQueueRoutes } from './queues/index.js';
import { TimerEngine } from './time/timers.js';
import type { NightModeSettings } from './settings/night-mode.js';
import { IntegrationMetrics, PgLastSuccessReader, PgBaselineStore, PgProcessMetricsStore, TelephonyMetrics, CoreMetrics, registerMetricsExposition, registerMetricsRoutes } from './metrics/index.js';
import { PgEvalCorrectionStore, PgPromptChangeGate, registerEvalRoutes } from './canvas/index.js';
import { PgRegressionResultStore, createRegressionRunnerFromEnv } from './canvas/index.js';
import { registerDashboardRoutes } from './dashboard/index.js';
import { PgKbSearch, createEmbedderFromEnv, registerKbRoutes } from './kb/index.js';
import { PgProcessorRepo, PgAiSystemRepo, PgRopaRepo, registerComplianceAdminRoutes, processorsFromRepo } from './compliance/index.js';
import { createLlmFromEnv, registerLlmBudgetRoute, registerLlmCompleteRoute, isCoreLlmGatewayEnabled } from './llm/index.js';
import { natsAuthFromEnv } from './bus/nats-auth.js';
import { wireErasure, registerErasureRoutes } from './erasure/index.js';
import { buildServicePoolPolicy, type PoolDeniedInfo, ProcessEngine, PgProcessStore, createWorkflow, createNatsEventSource, startProcessConsumer } from './process/index.js';
import { BreakerRegistry, KillSwitchService, PgAgentDirectory, PgApprovalVerifier, PgCounterStore, PgKillSwitchStore, registerKillSwitchRoute } from './safety/index.js';
import { NodemailerSmtpClient } from './mail/nodemailer-client.js';
import { registerSecurityHeaders, registerWeb } from './web/index.js';
import { InstanceWhistleVault, PgWhistleStore, parseWhistleSettings, registerWhistleRoutes } from './whistle/index.js';
import { loadNextHandler } from './web/next.js';
import { createKsefExport } from './p2p/ksef-export/wire.js';
import { registerKsefExportRoutes } from './p2p/ksef-export/routes.js';
import { createErpImport } from './p2p/erp-import/wire.js';
import { wireCollections } from './collections/wire.js';
import { buildBankExecDeps } from './p2p/bank-exec-wire.js';
import { wireLegal } from './legal/wire.js';
import { registerErpImportRoutes } from './p2p/erp-import/routes.js';
import { createSupport } from './support/wire.js';
import { fileURLToPath } from 'node:url';
import { registerSupportRoutes } from './support/routes.js';
import { EnsureDefinitionProcessStore, InMemoryControlPlaneState, InMemoryManifestStore, InMemoryTaskReader, PgControlPlaneState, PgManifestStore, PgTaskReader, ProcessCatalog, ControlPlaneService, type CpScope, registerControlPlaneRoutes } from './control-plane/index.js';
import { InMemoryProcessStore } from './process/engine.js';
import { createLogistics } from './logistics/wire.js';
import { registerLogisticsRoutes } from './logistics/routes.js';
import { createProduction } from './production/wire.js';
import { registerProductionRoutes } from './production/routes.js';
import { FakeProductionExecution } from './production/ports.js';
import { createMaintenance } from './maintenance/wire.js';
import { registerMaintenanceRoutes } from './maintenance/routes.js';
import { FakeMaintenanceScheduling } from './maintenance/ports.js';
import { createPortals } from './portals/wire.js';
import { registerPortalsRoutes } from './portals/routes.js';
import { FakePortalReadPort } from './portals/ports.js';
import { createHr } from './hr/wire.js';
import { registerHrRoutes } from './hr/routes.js';
import { wireIsms } from './isms/wire.js';
import { registerIsmsRoutes } from './isms/routes.js';
import { wireQms } from './qms/wire.js';
import { registerQmsRoutes } from './qms/routes.js';
import { wireItsm } from './itsm/wire.js';
import { registerItsmRoutes } from './itsm/routes.js';
import { wireBhp } from './bhp-esg/wire.js';
import { registerBhpRoutes } from './bhp-esg/routes.js';
import { wirePolicies } from './policies/wire.js';
import { registerPoliciesRoutes } from './policies/routes.js';
import { wireInsurance } from './insurance/wire.js';
import { registerInsuranceRoutes } from './insurance/routes.js';
import { createAuthorities } from './authorities/wire.js';
// Fale 48-53: nowe dzialy (moduly z flaga *_ENABLED, domyslnie wylaczone; porty zewnetrzne to FAKE, tryb draft).
import { createProfiles } from './profiles/wire.js';
import { registerProfilesRoutes } from './profiles/routes.js';
import { createIndustry } from './industry/wire.js';
import { registerIndustryRoutes } from './industry/routes.js';
import { registerSmallTeamRoutes } from './small-team/routes.js';
import { createSmallTeam, isSmallTeamEnabled } from './small-team/wire.js';
import { autoAccreditAgent, isAutoAccreditEnabled, pgAutoAccreditUnit } from './agents/auto-accreditation.js';
import { agentUuidFor } from './agent-identity/seed.js';
import { createAiHr } from './ai-hr/wire.js';
import { createCustomRole } from './ai-hr/custom-role-wire.js';
import { registerCustomRoleRoutes } from './ai-hr/custom-role-routes.js';
import { registerAiHrRoutes } from './ai-hr/routes.js';
import { createAgentHirePort, createPgIdentityPort } from './agent-identity/hire-adapter.js';
import { createLedger } from './ledger/wire.js';
import { createSalesInvoicing } from './sales-invoicing/wire.js';
import { registerSalesInvoicingRoutes } from './sales-invoicing/routes.js';
import { FakeCrmLookup, FakeReceivables, FakeKsefInvoicePort } from './sales-invoicing/ports.js';
import { CollectionsReceivablesAdapter, CrmCompanyLookup } from './sales-invoicing/adapters.js';
import { SalesToCashSlice, isSalesToCashEnabled } from './sales-to-cash/index.js';
import { createDashboardSources } from './dashboard/index.js';
import { registerLedgerRoutes } from './ledger/routes.js';
import { createPmo } from './pmo/wire.js';
import { createProjectDirectory, createProjects } from './projects/wire.js';
import { registerProjectsRoutes } from './projects/routes.js';
import { registerPmoRoutes } from './pmo/routes.js';
import { FakeProjectDirectory } from './table-kit/table.js';
import { createBudgeting } from './budgeting/wire.js';
import { registerBudgetingRoutes } from './budgeting/routes.js';
import { FakeActualsPort } from './budgeting/types.js';
import { createRisk } from './risk/wire.js';
import { registerRiskRoutes } from './risk/routes.js';
import { FakeDpiaPort, FakeProjectPort, FakeProcessPort } from './risk/ports.js';
import { createProcurement } from './procurement/wire.js';
import { registerProcurementRoutes } from './procurement/routes.js';
import { FakeSupplierVerification, FakeSupplierDispatch } from './procurement/ports.js';
import { createPr } from './pr-comms/wire.js';
import { registerPrRoutes } from './pr-comms/routes.js';
import { createIr } from './investor-relations/wire.js';
import { registerIrRoutes } from './investor-relations/routes.js';
import { createGroup } from './group/wire.js';
import { registerGroupRoutes } from './group/routes.js';
import { createKm } from './knowledge-mgmt/wire.js';
import { registerKmRoutes } from './knowledge-mgmt/routes.js';
import { createFacilities } from './facilities/wire.js';
import { registerFacilitiesRoutes } from './facilities/routes.js';
import { createRnd } from './r-and-d/wire.js';
import { registerRndRoutes } from './r-and-d/routes.js';
import { createBi } from './bi/wire.js';
import { registerBiRoutes } from './bi/routes.js';
import { createWebhooks, WebhookRunLoop } from './webhooks/wire.js';
import { registerWebhookRoutes } from './webhooks/routes.js';
import { wireInboundWebhooks, wireSmsDlr } from './connectors/wire.js';
import { InboundWebhookRegistry } from './webhooks/inbound/index.js';
import { registerAuthorityRoutes } from './authorities/routes.js';
import { createControls } from './controls/wire.js';
import { registerControlsRoutes } from './controls/routes.js';
import { FakeRiskRefPort } from './controls/ports.js';
import { createInternalAudit } from './internal-audit/wire.js';
import { registerInternalAuditRoutes } from './internal-audit/routes.js';
import { FakeControlRefPort } from './internal-audit/ports.js';
import { createAgile } from './agile/wire.js';
import { registerAgileRoutes } from './agile/routes.js';
import { createServiceBilling } from './service-billing/wire.js';
import { registerServiceBillingRoutes } from './service-billing/routes.js';
import { createChangeMgmt } from './change-mgmt/wire.js';
import { registerChangeMgmtRoutes } from './change-mgmt/routes.js';
import { createLeanSixsigma } from './lean-sixsigma/wire.js';
import { registerLeanSixsigmaRoutes } from './lean-sixsigma/routes.js';
import { registerCollectionsRoutes } from './collections/routes.js';
import { registerLegalRoutes } from './legal/routes.js';
import { createStrategy } from './strategy/wire.js';
import { registerStrategyRoutes } from './strategy/routes.js';
import { FakeKpiPort } from './strategy/types.js';
import { createBoard } from './board/wire.js';
import { registerBoardRoutes } from './board/routes.js';
import { createPayroll } from './payroll/wire.js';
import { registerPayrollRoutes } from './payroll/routes.js';
import { FakeDeductionsPort } from './payroll/types.js';
import { wireCrm } from './crm/wire.js';
import { registerCrmRoutes } from './crm/routes.js';
import { wireMarketing } from './marketing/wire.js';
import { registerMarketingRoutes } from './marketing/routes.js';
import { FakeCarrierConnector } from '@acos/connector-carrier';
import { FakeJpkConnector } from '@acos/connector-jpk';
import { FakeZusConnector } from '@acos/connector-zus';
import { FakeEdeklaracjaConnector } from '@acos/connector-edeklaracje';

// Sekrety czytane z plików (Docker secrets), nigdy z wartości env.
import { readFileSync } from 'node:fs';
import { enforceRuntimeRole, resolveRuntimeDbConfig, runtimeDbUrl, usePersistentStores } from './db-runtime.js';
const secret = (envName: string): string => readFileSync(requireEnv(envName), 'utf8').trim();
function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Brak zmiennej ${name}`);
  return v;
}

// L-03: na produkcji klucz skrotu numerow telefonu jest obowiazkowy (poza produkcja dziala fallback deweloperski).
if (process.env['NODE_ENV'] === 'production') requireEnv('ACOS_PHONE_LOOKUP_KEY');
// P2-3: klucz HMAC dla refHash (meta audytu). Na produkcji obowiazkowy (fail closed), poza nia opcjonalny (klucz testowy).
const auditHmacFile = process.env['ACOS_AUDIT_HMAC_KEY_FILE'];
if (auditHmacFile) initRefHashKey(parseRefHashKey(readFileSync(auditHmacFile, 'utf8')));
else if (process.env['NODE_ENV'] === 'production') requireEnv('ACOS_AUDIT_HMAC_KEY_FILE');

// W3: wspolny logger z redakcja PII (ACOS_LOG_LEVEL, domyslnie info).
const appLog = loggerFromEnv(process.env);
// DATE jako string 'YYYY-MM-DD' (bez przesuniecia o dzien przy TZ != UTC).
pg.types.setTypeParser(1082, (v: string) => v);
const dbCfg = resolveRuntimeDbConfig(process.env, secret);
const pool = new pg.Pool({ host: dbCfg.host, user: dbCfg.user, database: dbCfg.database, password: dbCfg.password, max: 5 });
// Restart Postgresa zrywa polaczenia w puli: bez handlera 'error' to uncaughtException (chaos w45).
pool.on('error', (err) => appLog.error(`pg pool: ${err.message}`));
// Domyslnie 10 prob co 2 s (20 s): dluzsza przerwa NATS zamykala polaczenie na stale (chaos w45).
const nc = await connect({ servers: requireEnv('NATS_URL'), ...natsAuthFromEnv(process.env, secret), maxReconnectAttempts: -1, reconnectTimeWait: 2000 });

const clock = new SystemClock();
const secrets: SecretStore = new SopsAgeSecretStore({
  filePath: requireEnv('SECRETS_FILE'),
  ageRecipient: requireEnv('SECRETS_AGE_RECIPIENT'),
  ageKeyFile: requireEnv('SECRETS_AGE_KEY_FILE'),
});
await ensureAuditKey(secrets, pool);
await ensureKek(secrets, pool);
// Klucz podpisu tokenow Bearer (JWT HS256) tworzony raz; bez niego core nie zweryfikuje zadnego tokenu serwisowego.
await ensureSecretKey(secrets, API_TOKEN_KEY_NAME);
const sql = createClient(runtimeDbUrl(dbCfg));
await enforceRuntimeRole(dbCfg, process.env, pool, (m) => appLog.warn(m));
const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: (m: string) => appLog.warn(m),
  error: (m: string) => appLog.error(m),
};
const audit = new PgAuditSink({ pool, secrets, clock });
// M1-T13: rejestr zgodności obsluguje wylacznie ludzi z rolami (Bearer dla agentow odpada).
const channelCatalog = createDefaultChannelRegistry(process.env);
const complianceAuth = async (req: Parameters<typeof authenticate>[0]) => {
  const id = await authenticate(req);
  if (id?.kind !== 'human') return undefined;
  return { id: canonicalActorId(id), role: id.role };
};
const killSwitch = new KillSwitchService(new PgKillSwitchStore(pool), audit, {
  directory: new PgAgentDirectory(pool),
  approvals: new PgApprovalVerifier(pool),
});
const vault = new PiiVaultRepo(
  sql,
  new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => clock.now() }),
);
// Kotwiczenie głowy audytu (ADR-0009): tylko gdy skonfigurowano katalog WORM. OTS podłączany osobno (opcjonalny).
// W produkcji AUDIT_WORM_DIR jest wymagane (start odmawia; wyjątek: ACOS_ALLOW_NO_WORM=1).
const { dir: wormDir, warning: wormWarning } = resolveWormConfig(process.env);
if (wormWarning) logger.warn(wormWarning);
if (wormDir) {
  const anchors = new AnchorService({
    pool,
    worm: new FileWormStore(`${wormDir}/anchors.jsonl`),
    clock,
    nightMode: async () => parseNightMode((await pool.query('SELECT value FROM instance_settings WHERE key = $1', ['night_mode'])).rows[0]?.value),
  });
  anchors.start((e) => logger.error(`anchor: ${e instanceof Error ? e.message : String(e)}`));
}
// ACOS_INSECURE_COOKIES=1 tylko do lokalnego HTTP (bez TLS); w produkcji cookie __Host- z Secure.
const secureCookies = process.env['ACOS_INSECURE_COOKIES'] !== '1';
const stepSource = new NatsStepSource({ nc });
const accounts = new PgAccountStore(pool);
// Poczta wychodzaca: domyslnie draft; realny SMTP tylko z MAIL_MODE=smtp + MAIL_REAL_DECISION_REF (decyzja usera).
export const { sender: mailSender, mode: mailMode } = createMailSender(process.env, (c) => new NodemailerSmtpClient(c), new PgCounterStore(pool, clock));
logger.warn(`poczta wychodzaca: tryb ${mailMode}`);
// Rejestr breakerow (stan w Postgresie przez rate_counters); nazwane breakery rejestruja moduly przez register().
export const breakerRegistry = new BreakerRegistry(new PgCounterStore(pool, clock));
// W3: breaker wydatkow Ads (>20%/h, ACOS_ADS_*); kazdy przyszly klient API Ads przechodzi przez assertAllowed()/recordSpend().
export const adsSpendGuard = new AdsSpendGuard(new PgCounterStore(pool, clock), () => clock.now().getTime(), adsBreakerConfigFromEnv(process.env));
// Produkcyjna brama LLM z budżetem (W22): limity z env, domyślne konserwatywne (docs/runbooks/capacity.md).
export const { budget: llmBudget, gateway: llmGateway } = createLlmFromEnv({
  env: process.env,
  store: new PgCounterStore(pool, clock),
  clock,
  audit,
  db: pool,
  processors: processorsFromRepo(new PgProcessorRepo(pool)),
});
const sessions = new SessionService({ store: new PgSessionStore(pool), clock });
const authenticate = createAuthenticator({
  bearer: bearerAuthenticator(new TokenService({ secrets, clock })),
  sessions,
  accounts,
  secureCookies,
});
// UI (Next) jest opcjonalne: bez WEB_DIR core obsługuje wyłącznie API.
const webDir = process.env['WEB_DIR'];
const webHandler = webDir ? await loadNextHandler(webDir) : undefined;

let resolveNotifier!: (d: NotificationDispatcher) => void;
const notifierReady = new Promise<NotificationDispatcher>((r) => {
  resolveNotifier = r;
});
// OIC-T12: przeplyw zmiany zlotej reguly (propozycja -> decyzja czlowieka -> nowa wersja).
// PolicyEngine czyta efektywny katalog synchronicznie z cache; refresh przy starcie i po kazdej decyzji.
const goldenChange = createGoldenChangeService({ pool, audit, clock });
await goldenChange.refresh();
// H2: inbox trwaly w Postgresie (approvals + inbox_drafts, migracja 0087). Poza trybem trwalym
// (ACOS_PERSISTENT_STORES, DATABASE_URL albo NODE_ENV=production) zostaje wersja pamieciowa.
// Magazyny trwale wybiera sie po fladze/produkcji, nie po DATABASE_URL (adres z haslem nie trafia do env).
const persistentStores = usePersistentStores(process.env);
const inboxStore: InboxStore = persistentStores ? new PgInboxStore(pool) : new InMemoryInboxStore(clock);
// M1-T11: produkcyjny PolicyEngine (intencje, autonomia, etykieta AI); konsumentow dopina warstwa agentow.
// ADR-0025: polityki akceptacji (magazyn w Postgresie, rozstrzyganie trybu, jedyna sciezka zapisu = modul admina).
export const approvalPolicyStore = new PgApprovalPolicyStore(pool);
const approvalPolicyAdmin = new ApprovalPolicyAdmin(approvalPolicyStore, audit);
export const policyEngine = createPolicyEngine({
  approvals: new StoreApprovalResolver(approvalPolicyStore),
  db: pool,
  killSwitch,
  audit,
  inbox: inboxStore,
  goldenRules: goldenChange.effectiveRules,
  clock,
});
// M2-H1: filtr narzedzi MCP (karta stanowiskowa z manifestow skilli); przekazywany do startMcpHttpServer({ access, catalog }).
export const mcpAccess = createMcpAccess({ db: pool, clock });
const coreMetrics = new CoreMetrics();
for (const w of trustProxyWarnings(process.env)) logger.warn(w);
// Konsument intent.* (durable 'policy-engine', ack po decyzji); policy-engine jedynym producentem cmd.*.
const intentConsumer = createIntentConsumer({
  source: await createNatsIntentSource(nc.jetstream(), await nc.jetstreamManager()),
  engine: policyEngine,
  db: pool,
  audit,
  clock,
  alerts: new NotifyAlertSink({
    // dispatcher powstaje nizej; do chwili obslugi alertu jest juz zainicjowany
    notifier: { notify: async (p, n) => (await notifierReady).notify(p, n) },
    recipients: async () =>
      (await pool.query("SELECT person_id FROM user_accounts WHERE role = 'admin' AND is_active")).rows.map((r) => String(r['person_id'])),
    log: (m) => logger.error(m),
  }),
  publish: async (m) => {
    await nc.jetstream().publish(EVT_INTERNAL_MESSAGE, new TextEncoder().encode(JSON.stringify(m)));
  },
  logger,
});
const stopIntentDlq = await startIntentDlq({ nc, env: process.env, metrics: coreMetrics, audit, clock, systemActorId: process.env['ACOS_SYSTEM_ACTOR_ID'] ?? '00000000-0000-4000-8000-000000000001', logger });
void intentConsumer.run().catch((e) => logger.error(`intent-consumer: ${e instanceof Error ? e.message : String(e)}`));
// P1-F: pula agenta serwisowego tylko dla procesow z allowlisty (domyslnie: bez krokow approval) i bez agentow wysokiego ryzyka.
const processesDir = fileURLToPath(new URL('../../../processes', import.meta.url));
const servicePoolPolicy = buildServicePoolPolicy(process.env, ProcessCatalog.fromDir(processesDir).poolDefaultNames());
const poolStoreOpts = {
  policy: servicePoolPolicy,
  onPoolDenied: async (d: PoolDeniedInfo, tx: unknown): Promise<void> => {
    await audit.append({
      actor: { kind: 'system', id: process.env['ACOS_SYSTEM_ACTOR_ID'] ?? '00000000-0000-4000-8000-000000000001' },
      action: 'process.pool_task_held',
      meta: { process_name: d.processName, agent_id: d.logicalAgentId, kind: d.taskType, reason_code: d.reasonCode },
    }, { tx });
  },
};
const processStore = new PgProcessStore(pool, poolStoreOpts);
// W7: silnik DAG za flaga ACOS_WORKFLOW_ENABLED=1 (domyslnie wylaczony, tryb draft).
const workflow = createWorkflow({ pool, clock, env: process.env, definitions: () => processStore.definitions() });
export const processEngine = new ProcessEngine({ store: processStore, inbox: inboxStore, clock, ...(workflow ? { workflow: workflow.runtime } : {}) });

// Kanał zgłoszeń nieprawidłowości (M1-T15): ustawienia czytane z instance_settings przy każdym
// żądaniu (admin może zmienić rolę odbioru i termin przyjęcia bez restartu).
const whistleKeys = new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => clock.now() });
// G4: dzienny job retencji (crypto-shredding i usuwanie zamknietych incydentow), tylko 07:00-18:00 poza cisza nocna.
const retentionJob = createRetentionJob({
  db: pool,
  audit,
  clock,
  shred: (id) => whistleKeys.shred(id),
  settings: async () => parseNightMode((await pool.query('SELECT value FROM instance_settings WHERE key = $1', ['night_mode'])).rows[0]?.value),
  onError: (e) => logger.error(`retention: ${e instanceof Error ? e.message : String(e)}`),
});
const whistleSettings = async () => {
  const { rows } = await pool.query('SELECT key, value FROM instance_settings WHERE key = ANY($1)', [
    ['whistle_access_role', 'whistle_ack_days'],
  ]);
  const map = new Map(rows.map((r: { key: string; value: unknown }) => [r.key, r.value]));
  const role = parseWhistleSettings(
    map.get('whistle_access_role') === undefined ? undefined : { access_role: map.get('whistle_access_role') },
  ).access_role;
  const days = parseWhistleSettings(
    map.get('whistle_ack_days') === undefined ? undefined : { ack_days: map.get('whistle_ack_days') },
  ).ack_days;
  return { access_role: role, ack_days: days, tz: 'Europe/Warsaw' };
};

// M2-T04: zastepstwa i delegowanie uprawnien zatwierdzania (katalog osob nad people/user_accounts).
const delegations = new DelegationService({
  store: new PgDelegationStore(pool),
  clock,
  audit,
  directory: {
    kindOf: async (personId) => {
      const { rows } = await pool.query('SELECT kind FROM people WHERE id = $1', [personId]);
      const kind = (rows[0] as { kind?: string } | undefined)?.kind;
      return kind === 'human' || kind === 'agent' ? kind : null;
    },
    roleOf: async (personId) => {
      const { rows } = await pool.query('SELECT role FROM user_accounts WHERE person_id = $1 AND is_active', [personId]);
      return (rows[0] as { role?: string } | undefined)?.role ?? null;
    },
  },
});

// M2-T07: Web Push (VAPID) tylko gdy sa klucze w SecretStore i biblioteka `web-push`; bez nich powiadomienia nie ida push.
let pushSender: VapidPushSender | undefined;
if ((await secrets.has('vapid_private_key')) && (await secrets.has('vapid_public_key'))) {
  try {
    const modName = 'web-push';
    const mod = (await import(modName)) as { default: WebPushClient };
    pushSender = new VapidPushSender(mod.default, {
      subject: process.env['VAPID_SUBJECT'] ?? 'mailto:admin@localhost',
      publicKey: (await secrets.get('vapid_public_key')).toString('utf8').trim(),
      privateKey: (await secrets.get('vapid_private_key')).toString('utf8').trim(),
    });
  } catch (e) {
    logger.warn(`push wylaczony: ${e instanceof Error ? e.message : String(e)}`);
  }
}
const { dispatcher: notifier, subs: pushSubs } = createNotifications({ db: pool, clock, ...(pushSender ? { push: pushSender } : {}) });
resolveNotifier(notifier);
// H-01: eksport paczek KSeF; domyslnie wylaczony (KSEF_EXPORT_ENABLED=1 wlacza), tylko okno 07:00-18:30 Warszawa.
const integrationMetrics = new IntegrationMetrics();
const telephonyMetrics = new TelephonyMetrics();
const ksefExport = createKsefExport({ db: pool, clock, env: process.env, metrics: integrationMetrics, onError: (e) => logger.error(`ksef-export: ${e instanceof Error ? e.message : String(e)}`) });
// I-03: import PO/PZ z ERP; domyslnie wylaczony (ERP_IMPORT_ENABLED=1 wlacza), tylko okno 07:00-18:30 Warszawa.
const erpImport = createErpImport({ db: pool, clock, env: process.env, metrics: integrationMetrics, inbox: inboxStore, audit, onError: (e) => logger.error(`erp-import: ${e instanceof Error ? e.message : String(e)}`) });
const collections = wireCollections({ db: pool, clock, env: process.env, inbox: inboxStore, audit, bankExec: buildBankExecDeps({ db: pool, clock, env: process.env, killSwitch, audit }) });
// Flagi CRM_ENABLED / MARKETING_ENABLED / LEGAL_ENABLED / COLLECTIONS_ENABLED (domyslnie wylaczone; trasy niezarejestrowane gdy wylaczone).
const legal = wireLegal({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
// Fala 47: dzialy firmy. Moduly z flaga sa domyslnie wylaczone; porty zewnetrzne to FAKE (tryb draft), produkcyjne wstrzykiwane osobno.
// Rejestr odmow art. 17 RODO: domyslnie wylaczony (ACOS_ERASURE_REGISTRY_ENABLED=1), trasy tylko przy fladze.
const erasure = wireErasure({ db: pool, clock, env: process.env });
const crm = wireCrm({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
// Marketing korzysta ze zgod z CRM: bez wlaczonego CRM modul marketing nie startuje.
const marketing = crm ? wireMarketing({ db: pool, clock, env: process.env, inbox: inboxStore, audit, crm: crm.service }) : undefined;
const support = createSupport({ db: pool, clock, env: process.env, audit, inbox: inboxStore, channels: channelCatalog, night: () => queueNight });
const logistics = createLogistics({ db: pool, clock, env: process.env, audit, inbox: inboxStore, carrier: new FakeCarrierConnector() });
const production = createProduction({ db: pool, clock, env: process.env, audit, inbox: inboxStore, execution: new FakeProductionExecution() });
const maintenance = createMaintenance({ db: pool, clock, env: process.env, audit, inbox: inboxStore, scheduling: new FakeMaintenanceScheduling() });
const portals = createPortals({ db: pool, clock, env: process.env, audit, inbox: inboxStore, read: new FakePortalReadPort() });
const hr = createHr({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
// Fala 51: system zarzadzania (ISMS, QMS, ITSM, BHP/ESG, polityki, ubezpieczenia); flagi *_ENABLED domyslnie wylaczone, porty fake.
const mgmtWiring = { db: pool, clock, env: process.env, inbox: inboxStore, audit };
const isms = wireIsms(mgmtWiring);
const qms = wireQms(mgmtWiring);
const itsm = wireItsm(mgmtWiring);
const bhp = wireBhp(mgmtWiring);
const policies = wirePolicies(mgmtWiring);
const insurance = wireInsurance(mgmtWiring);
const authorities = createAuthorities({ db: pool, clock, env: process.env, inbox: inboxStore, audit, ports: { jpk_v7: new FakeJpkConnector(), zus_dra: new FakeZusConnector(), edeklaracja: new FakeEdeklaracjaConnector() } });
const w48 = { db: pool, clock, env: process.env, inbox: inboxStore, audit };
const profiles = createProfiles(w48);
// W8: AI HR (AI_HR_ENABLED=1): wywiad SIPOC -> szkic roli -> zatrudnienie po zatwierdzeniu w inboxie (tozsamosc + profil + zespol przez repo).
// Przelaczniki opcjonalnych integracji (domyslnie OFF; cache 30 s). Auto-akredytacja: DB + env tylko wymusza OFF.
const featureSettings = new FeatureSettingsService(new PgFeatureStore(pool), audit, clock);
const autoAccreditDeps = { enabled: () => isAutoAccreditEnabled(process.env, featureSettings), audit, clock, unit: pgAutoAccreditUnit(pool) };
const aiHr = createAiHr({ ...w48, autoAccredit: (draftId, actorId) => autoAccreditAgent(autoAccreditDeps, { agent: { personId: agentUuidFor(`ai-hr:${draftId}`) }, actorId, correlationId: draftId }), hirePort: createAgentHirePort({ identity: createPgIdentityPort(sql, new AgentIdentityRepo(sql, vault)), teams: new PgTeamRepo(pool) }) });
// ADR-0026: wlasna rola przez agenta HR (AI_HR_ENABLED=1 + AI_HR_CUSTOM_ROLE_ENABLED=1); LLM przez brame (ADR-0005), PII skanowane detektorem (ADR-0006).
const smallTeam = createSmallTeam({ ...w48, policies: approvalPolicyAdmin, ...(aiHr ? { hr: aiHr.service } : {}) });
const customRole = createCustomRole({ ...w48, pii: new HardenedPiiDetector(), gateway: llmGateway, ...(aiHr ? { hire: aiHr.service } : {}) });
const industry = createIndustry({ ...w48, ...(profiles ? { profiles: profiles.service } : {}) });
const ledger = createLedger(w48);
// Realne adaptery na magazynach CRM/windykacji gdy moduly wlaczone; inaczej dotychczasowe Fake (zachowanie wsteczne).
const salesInvoicing = createSalesInvoicing({
  ...w48,
  crm: crm ? new CrmCompanyLookup(crm.service) : new FakeCrmLookup(),
  receivables: collections.service ? new CollectionsReceivablesAdapter(collections.service) : new FakeReceivables(),
  ksef: new FakeKsefInvoicePort(),
});
// Konsument zdarzen evt.* -> silnik procesow (ACOS_WORKFLOW_ENABLED=1 + ACOS_PROCESS_CONSUMER_ENABLED=1); plaster sprzedaz->gotowka dodatkowo ACOS_SALES_TO_CASH_ENABLED=1.
const salesToCash = isSalesToCashEnabled(process.env) && crm && salesInvoicing && ledger ? new SalesToCashSlice({ crm: crm.service, invoicing: salesInvoicing.service, ledger: ledger.service }) : undefined;
void startProcessConsumer({
  env: process.env,
  engine: processEngine,
  logger,
  source: async () => createNatsEventSource(nc.jetstream(), await nc.jetstreamManager()),
  ...(salesToCash ? { onEvent: salesToCash.onEvent } : {}),
}).catch((e) => logger.error(`process-consumer: ${e instanceof Error ? e.message : String(e)}`));
// projects: PROJECTS_ENABLED=1 wlacza modul; PROJECTS_DIRECTORY=real podmienia FakeProjectDirectory w pmo/agile na adapter z projects.
const projects = createProjects(w48);
const pmo = createPmo({ ...w48, projects: createProjectDirectory(projects, process.env, new FakeProjectDirectory()) });
const budgeting = createBudgeting({ ...w48, actuals: new FakeActualsPort() });
const risk = createRisk({ ...w48, ports: { dpia: new FakeDpiaPort(), project: new FakeProjectPort(), process: new FakeProcessPort() } });
const procurement = createProcurement({ ...w48, verification: new FakeSupplierVerification(), dispatch: new FakeSupplierDispatch() });
const prComms = createPr(w48);
const strategy = createStrategy({ db: pool, clock, env: process.env, inbox: inboxStore, audit, kpiPort: new FakeKpiPort() });
const board = createBoard({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
const payroll = createPayroll({ db: pool, clock, env: process.env, inbox: inboxStore, audit, deductions: new FakeDeductionsPort() });
// Fala 50: kontrole wewnetrzne i audyt wewnetrzny; domyslnie wylaczone (CONTROLS_ENABLED / AUDIT_ENABLED), porty fake (tryb draft, ADR-0023).
const controls = createControls({ db: pool, clock, env: process.env, inbox: inboxStore, audit, ports: { risks: new FakeRiskRefPort() } });
const internalAudit = createInternalAudit({ db: pool, clock, env: process.env, inbox: inboxStore, audit, ports: { controls: new FakeControlRefPort() } });
// W49: moduly agile/service-billing/change-mgmt/lean-sixsigma (domyslnie wylaczone). Katalog projektow: fake do czasu adaptera modulu projects (integrator).
const w49Projects = createProjectDirectory(projects, process.env, new FakeProjectDirectory());
const agile = createAgile({ db: pool, clock, env: process.env, inbox: inboxStore, audit, projects: w49Projects });
const serviceBilling = createServiceBilling({ db: pool, clock, env: process.env, inbox: inboxStore, audit, projects: w49Projects });
const changeMgmt = createChangeMgmt({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
const leanSixsigma = createLeanSixsigma({ db: pool, clock, env: process.env, inbox: inboxStore, audit });
const irW53 = createIr(w48);
const groupW53 = createGroup(w48);
const kmW53 = createKm(w48);
const facilitiesW53 = createFacilities(w48);
const rndW53 = createRnd(w48);
const biW53 = createBi(w48);
const webhooksW9 = createWebhooks(w48);
const webhookLoop = webhooksW9 ? new WebhookRunLoop(webhooksW9.service, (e) => logger.warn(`webhooki runDue: ${e instanceof Error ? e.message : String(e)}`)) : undefined;
// Znaczniki ostatniego sukcesu przezywaja restart: seed z bazy (blad odczytu nie blokuje startu).
await integrationMetrics.seedLastSuccess(new PgLastSuccessReader(pool));
const notificationReleaseLoop = createNotificationReleaseLoop({
  clock,
  dispatcher: notifier,
  onError: (e) => logger.warn(`release kolejki powiadomien: ${e instanceof Error ? e.message : String(e)}`),
});
const chatOps = await createChatOps({
  db: pool,
  clock,
  inbox: inboxStore,
  secrets,
  ...(process.env['CHATOPS_RP_ID'] ? { rpId: process.env['CHATOPS_RP_ID'] } : {}),
  ...(process.env['CHATOPS_ORIGIN'] ? { origin: process.env['CHATOPS_ORIGIN'] } : {}),
  amountThresholdMinor: Number(process.env['CHATOPS_AMOUNT_THRESHOLD_MINOR'] ?? 100000),
  instanceId: process.env['ACOS_INSTANCE_ID'] ?? 'acos',
});
const handoverService = createHandoverService({ db: pool, audit, clock, notifier });
const personAuth = personAuthenticator(authenticate);

// OIC-T06: kolejki dzialowe z SLA. Ustawienia ciszy nocnej odswiezane z bazy co obrot petli (silnik czyta je synchronicznie).
let queueNight: NightModeSettings = { enabled: false, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const refreshQueueNight = async (): Promise<void> => {
  try {
    queueNight = parseNightMode((await pool.query('SELECT value FROM instance_settings WHERE key = $1', ['night_mode'])).rows[0]?.value);
  } catch (e) {
    logger.error(`kolejki: night_mode: ${e instanceof Error ? e.message : String(e)}`);
  }
};
const queueTimers = new TimerEngine(clock, () => queueNight);
const queueRepo = new PgQueueRepo(pool);
const queueService = new DeptQueueService({ repo: queueRepo, clock, timers: queueTimers, night: () => queueNight, audit });
const escalationService = new EscalationService({
  repo: new PgEscalationRepo(pool),
  queues: queueRepo,
  directory: {
    isActive: async (personId) => {
      const r = await pool.query('SELECT is_active FROM people WHERE id = $1', [personId]);
      return r.rows[0]?.['is_active'] === true;
    },
  },
  delegations: new StoreDelegationSource(new PgDelegationStore(pool)),
  notifier: { notify: async (n) => logger.warn(`eskalacja: pozycja ${n.itemId} poziom ${n.level} osoba ${n.personId} (${n.raci})`) },
  clock,
  night: () => queueNight,
  audit,
});

const rateLimitCfg = rateLimitFromEnv(process.env, () => clock.now().getTime());
// W7: ślady OTLP tylko gdy ustawiono OTEL_EXPORTER_OTLP_ENDPOINT; inaczej no-op.
const telemetry = initTelemetry();
const app = buildApp({
  trustProxy: parseTrustProxy(process.env['ACOS_TRUST_PROXY']),
  httpMetrics: coreMetrics,
  cors: { origins: parseCorsOrigins(process.env['ACOS_CORS_ORIGINS']) },
  ...(rateLimitCfg ? { rateLimit: rateLimitCfg } : {}),
  register: (a) => {
    registerSecurityHeaders(a, { secure: secureCookies });
    registerAuthRoutes(a, { accounts, sessions, audit, clock, secureCookies });
    if (webHandler) registerWeb(a, { handler: webHandler, sessions, accounts, secureCookies });
    registerEventsRoute(a, {
      authenticate,
      killSwitch,
      store: new PgEventStore(pool),
      pii: vault,
      detector: new RegexPiiDetector(),
      secrets,
      clock,
      audit,
      inbox: inboxStore,
    });
    registerInboxRoutes(a, {
      store: inboxStore,
      audit,
      vault,
      clock,
      killSwitch,
      delegations,
      instanceId: process.env['ACOS_INSTANCE_ID'] ?? 'acos',
      authenticate: humanAuthenticator(authenticate),
    });
    registerApprovalPolicyRoutes(a, { admin: approvalPolicyAdmin, store: approvalPolicyStore, authenticate: humanAuthenticator(authenticate) });
    registerVerifyChainRoute(a, { pool, authenticate });
    // M2-T07: ChatOps i subskrypcje push (aktor = people.id); wylaczone bez sekretu chatops_code_pepper.
    if (chatOps) {
      registerChatOpsRoutes(a, {
        approval: chatOps.approval,
        subs: pushSubs,
        ...(chatOps.webauthn ? { webauthn: chatOps.webauthn } : {}),
        authenticate: async (req) => {
          const w = await personAuth(req);
          const role = w?.role;
          return w && (role === 'viewer' || role === 'approver' || role === 'compliance' || role === 'admin') ? { id: w.personId, role } : undefined;
        },
      });
    }
    // M2-T08: batch approvals (aktor = konto, jak w inbox).
    registerBatchRoutes(a, {
      store: inboxStore,
      rules: new PgBatchRuleStore(pool),
      audit,
      clock,
      instanceId: process.env['ACOS_INSTANCE_ID'] ?? 'acos',
      rates: new PgEditFreeRateReader(pool),
      authenticate: humanAuthenticator(authenticate),
    });
    // M2-T09: przekazanie sprawy (aktor = people.id).
    registerHandoverRoutes(a, { service: handoverService, authenticate: personAuth });
    // M1-T13: rejestr zgodności (systemy AI, ROPA, dostawcy) - tylko rola admin.
    registerComplianceAdminRoutes(a, {
      repos: {
        systems: new PgAiSystemRepo(pool),
        ropa: new PgRopaRepo(pool),
        processors: new PgProcessorRepo(pool),
      },
      audit,
      authenticate: complianceAuth,
    });
    // M3-T12: raport ekonomii i import pomiaru bazowego (admin/compliance).
    registerMetricsRoutes(a, {
      baseline: new PgBaselineStore(pool),
      metrics: new PgProcessMetricsStore(pool),
      authenticate: complianceAuth,
    });
    // W4: agregat Pulpitu (viewer+; sekcja ekonomii tylko admin/compliance).
    registerDashboardRoutes(a, {
      inbox: inboxStore,
      clock,
      metrics: new PgProcessMetricsStore(pool),
      baseline: new PgBaselineStore(pool),
      sources: createDashboardSources({ ledger: ledger?.service, collections: collections.service }),
      authenticate: humanAuthenticator(authenticate),
    });
    // W19: korekty eval i bramka zmian promptow (admin/compliance, tylko czlowiek; brak runnera regresji = 503).
    const evalCorrections = new PgEvalCorrectionStore(pool);
    // W21: runner regresji tylko gdy ustawiono REGRESSION_LLM_URL (inaczej trasa regresji zwraca 503).
    const regressionRunner = createRegressionRunnerFromEnv(process.env, {
      corrections: evalCorrections,
      results: new PgRegressionResultStore(pool),
    });
    registerEvalRoutes(a, {
      corrections: evalCorrections,
      changes: new PgPromptChangeGate(pool, clock),
      ...(regressionRunner ? { regressionRunner } : {}),
      authenticate: complianceAuth,
    });
    // W19: wyszukiwanie KB z filtrem ACL w SQL (czlowiek z sesja; FTS bez embeddera).
    registerKbRoutes(a, {
      search: new PgKbSearch(pool, createEmbedderFromEnv(process.env)),
      authenticate: async (req) => {
        const w = await personAuth(req);
        if (!w) return undefined;
        const teams = await pool.query('SELECT team_id FROM team_members WHERE person_id = $1', [w.personId]);
        const unit = await pool.query('SELECT org_unit_id FROM people WHERE id = $1', [w.personId]);
        const u = (unit.rows[0] as Record<string, unknown> | undefined)?.['org_unit_id'];
        return {
          personId: w.personId,
          teamIds: teams.rows.map((r) => String((r as Record<string, unknown>)['team_id'])),
          orgUnitIds: u ? [String(u)] : [],
        };
      },
    });
    // OIC-T12: kolejka zmian zlotych regul (propozycja: czlowiek lub agent; decyzja: wylacznie czlowiek z rola).
    registerGoldenChangeRoutes(a, {
      service: goldenChange,
      authenticate: async (req) => {
        const w = await personAuth(req);
        const role = w?.role;
        return w && (role === 'viewer' || role === 'approver' || role === 'compliance' || role === 'admin')
          ? { id: w.personId, role }
          : undefined;
      },
      authenticateAgent: async (req) => {
        const who = await authenticate(req);
        return who?.kind === 'service' ? { id: who.agentId } : undefined;
      },
    });
    // M2-T01: struktura organizacyjna (admin).
    registerOrgAdminRoutes(a, { repo: new PgOrgRepo(pool), audit, authenticate: complianceAuth });
    // M2-T04: zastepstwa (admin). Audyt robi DelegationService.
    registerDelegationAdminRoutes(a, { service: delegations, authenticate: complianceAuth });
    // M2-T06: zespoly (odczyt admin/approver, zapis admin).
    registerAddressBookRoutes(a, { repo: new PgAddressBookRepo(pool, vault), pii: vault, channels: channelCatalog, audit, authenticate: complianceAuth });
    // Zdjecia agentow po photo_ref: wlaczane tylko gdy ustawiono katalog zasobow Omniusa (ACOS_PHOTO_ASSET_DIR).
    const photoAssetDir = process.env['ACOS_PHOTO_ASSET_DIR'];
    if (photoAssetDir) registerPhotoServe(a, { store: new PgPhotoStore(pool), assets: new FsPhotoAssetReader(photoAssetDir), authenticate: complianceAuth });
    // Webhook Omniusa (podpis X-Nexus-Signature): flaga ACOS_PHOTO_WEBHOOK=1 i sekret ENGINE_WEBHOOK_SECRET w SecretStore.
    if (process.env['ACOS_PHOTO_WEBHOOK'] === '1') {
      registerPhotoWebhook(a, { secrets, store: new PgPhotoStore(pool) });
    }
    // E-02 / D-03 / ADR-0013: trasy SIP/SMS z produkcyjnym ChannelDispatcher; domyslnie tryb draft (ACOS_TELEPHONY_MODE).
    const telephony = registerTelephonyProduction({
      app: a,
      env: process.env,
      db: pool,
      vault,
      registry: channelCatalog,
      killSwitch,
      audit,
      clock,
      metrics: telephonyMetrics,
      authenticate: async (req) => {
        const id = await authenticate(req);
        if (id?.kind === 'human') return { kind: 'human', id: canonicalActorId(id) };
        if (id?.kind === 'service') return { kind: 'agent', id: id.agentId };
        return undefined;
      },
    });
    registerMetricsExposition(a, process.env['ACOS_METRICS_TOKEN'], [telephonyMetrics, integrationMetrics, coreMetrics]);
    logger.warn(`telefonia SIP/SMS: tryb ${telephony.mode}`);
    void telephony.ready.catch((e: unknown) => logger.error(`telefonia: synchronizacja kanalow nieudana: ${String(e)}`));
    registerTeamRoutes(a, { repo: new PgTeamRepo(pool), audit, authenticate: complianceAuth, permissions: new PgPermissionSource(pool) });
    // W19: odczyt rejestru dokumentow i Shared Canvas (tresc Canvas w pii_vault).
    // Zapis dokumentow (podpis, pisma): blob w MinIO gdy MINIO_* ustawione, inaczej pamiec procesu (dev).
    const docRepo = new PgDocumentRepo(pool);
    const docBlobs = createDocumentBlobAdapter({
      env: process.env, now: () => clock.now(), logger,
      keys: new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => clock.now() }),
    });
    const docPeople: PeopleLookup = {
      get: async (id) => {
        const { rows } = await pool.query('SELECT kind, is_active FROM people WHERE id = $1', [id]);
        const r = rows[0] as { kind?: string; is_active?: boolean } | undefined;
        return r && (r.kind === 'human' || r.kind === 'agent') ? { id, kind: r.kind, isActive: r.is_active !== false } : null;
      },
    };
    const docService = new DocumentService({
      repo: docRepo, numbers: new PgNumberAllocator(pool), people: docPeople, audit, clock,
      events: { publish: async (subject, payload) => void nc.publish(subject, new TextEncoder().encode(JSON.stringify(payload))) },
    });
    registerDocumentRoutes(a, {
      repo: docRepo,
      authenticate: complianceAuth,
      write: {
        signer: new DocumentSigner({ repo: docRepo, people: docPeople, audit, blobs: docBlobs, clock }),
        letters: new LetterGenerator({ svc: docService, blobs: docBlobs, clock }),
        blobs: docBlobs,
        authenticate: async (req) => {
          const id = await authenticate(req);
          return id?.kind === 'human' ? { id: id.personId, role: id.role } : undefined;
        },
      },
    });
    registerCanvasRoutes(a, { store: new PgCanvasStore(pool, new PiiVaultCanvasContent(vault), clock), authenticate: complianceAuth });
    // W22: wersje profilu agenta (konsument AgentIdentityRepo.addProfileVersion; admin/approver, audyt).
    registerProfileVersionRoutes(a, { store: new PgProfileVersionStore(new AgentIdentityRepo(sql, vault), pool), audit, authenticate: complianceAuth });
    // OIC-T05: skrzynki grupowe i funkcyjne (odczyt admin/approver, zapis admin).
    const mailboxStore = new PgMailboxStore(pool);
    registerMailboxRoutes(a, {
      service: new MailboxService({ store: mailboxStore, audit, permissions: new PgPermissionSource(pool) }),
      store: mailboxStore,
      authenticate: complianceAuth,
    });
    // OIC-T06: kolejki dzialowe z SLA (odczyt admin/approver, zapis admin).
    registerQueueRoutes(a, { service: queueService, repo: queueRepo, authenticate: complianceAuth });
    const aiLabel = new PgAiLabelSettings(pool);
    registerAiLabelRoute(a, {
      reader: aiLabel,
      writer: aiLabel,
      audit,
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who?.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    registerEventsStreamRoute(a, { authenticate, source: stepSource, canViewTask: taskViewPolicy(new PgTaskOwnership(pool)) });
    registerKsefExportRoutes(a, {
      ...(ksefExport ? { service: ksefExport.service } : {}),
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    registerErpImportRoutes(a, {
      ...(erpImport ? { service: erpImport.service } : {}),
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    const humanAuth = async (req: Parameters<typeof authenticate>[0]) => {
      const who = await authenticate(req);
      return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
    };
    if (erasure) registerErasureRoutes(a, { service: erasure.service, authenticate: humanAuth });
    if (isCoreLlmGatewayEnabled(process.env)) registerLlmCompleteRoute(a, {
      gateway: llmGateway,
      authenticate: humanAuth,
      authenticateService: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'service' ? { agentId: who.agentId } : undefined;
      },
    });
    // P0-2: trasy workera (JWT serwisowy, wlasnosc zadania, audyt); ta sama logika co mcp/http.ts.
    {
      const workerTasks = new PgTaskOwnership(pool);
      const workerPublisher = new NatsEnvelopePublisher(nc.jetstream());
      const instanceName = process.env['ACOS_INSTANCE_ID'] ?? 'acos';
      registerWorkerRoutes(a, {
        authenticate: async (req) => authenticate(req),
        tasks: workerTasks,
        audit,
        tools: {
          clock,
          newId: () => randomUUID(),
          instance: instanceName,
          namedQueries: {},
          vectorIndex: new EmptyVectorIndex(),
          intents: workerPublisher,
          approvals: new PgApprovalPort(pool),
          kpi: new AuditKpiSink(audit),
          taintLedger: new PgTaintLedgerStore(pool),
        },
        steps: new TaskStepReporter({ publisher: workerPublisher, clock, newId: () => randomUUID(), instance: instanceName, tasks: workerTasks }),
        access: withServicePoolCard(mcpAccess.access, async (id) => {
          const r = await pool.query(
            'SELECT 1 FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id WHERE a.id = $1 AND m.name = $2 AND a.status = $3',
            [id, SERVICE_MANIFEST_NAME, 'active'],
          );
          return r.rows.length > 0;
        }),
        catalog: mcpAccess.catalog,
      });
    }
    if (crm) registerCrmRoutes(a, { service: crm.service, authenticate: humanAuth });
    if (marketing) registerMarketingRoutes(a, { service: marketing.service, authenticate: humanAuth });
    const humanKindAuth = async (req: Parameters<typeof authenticate>[0]) => {
      const who = await authenticate(req);
      return who && who.kind === 'human' ? { kind: 'human' as const, id: who.personId, role: who.role } : undefined;
    };
    if (collections.service) registerCollectionsRoutes(a, { service: collections.service, authenticate: humanKindAuth });
    if (legal) registerLegalRoutes(a, { service: legal.service, authenticate: humanKindAuth });
    // W6: plaszczyzna sterowania REST (manifesty, agenci jako szkice, instancje procesow, lista zadan).
    // Poza trybem trwalym (in-process/e2e) manifesty, agenci, wnioski, zadania i instancje zostaja w pamieci.
    const hasDb = persistentStores;
    registerControlPlaneRoutes(a, {
      service: new ControlPlaneService({
        manifests: hasDb ? new PgManifestStore(pool) : new InMemoryManifestStore(),
        state: hasDb ? new PgControlPlaneState(pool) : new InMemoryControlPlaneState(),
        processes: hasDb ? new EnsureDefinitionProcessStore(pool, new PgProcessStore(pool, poolStoreOpts)) : new InMemoryProcessStore(),
        catalog: ProcessCatalog.fromDir(processesDir),
        tasks: hasDb ? new PgTaskReader(pool) : new InMemoryTaskReader(),
        audit,
        clock,
        ...(hasDb
          ? {
              unit: async <T,>(fn: (c: CpScope) => Promise<T>): Promise<T> => {
                const client = await pool.connect();
                try {
                  await client.query('BEGIN');
                  const out = await fn({ manifests: new PgManifestStore(client), state: new PgControlPlaneState(client), tx: client });
                  await client.query('COMMIT');
                  return out;
                } catch (e) {
                  await client.query('ROLLBACK').catch(() => undefined);
                  throw e;
                } finally {
                  client.release();
                }
              },
            }
          : {}),
      }),
      authenticate: humanAuth,
    });
    registerSupportRoutes(a, { ...(support ? { service: support.service } : {}), authenticate: humanAuth });
    registerLogisticsRoutes(a, { ...(logistics ? { service: logistics.service } : {}), authenticate: humanAuth });
    registerProductionRoutes(a, { ...(production ? { service: production.service } : {}), authenticate: humanAuth });
    registerMaintenanceRoutes(a, { ...(maintenance ? { service: maintenance.service } : {}), authenticate: humanAuth });
    registerPortalsRoutes(a, { ...(portals ? { service: portals.service } : {}), authenticate: humanAuth });
    registerHrRoutes(a, { ...(hr ? { service: hr.service } : {}), authenticate: humanAuth });
    registerIsmsRoutes(a, { ...(isms ? { service: isms.service } : {}), authenticate: humanAuth });
    registerQmsRoutes(a, { ...(qms ? { service: qms.service } : {}), authenticate: humanAuth });
    registerItsmRoutes(a, { ...(itsm ? { service: itsm.service } : {}), authenticate: humanAuth });
    registerBhpRoutes(a, { ...(bhp ? { service: bhp.service } : {}), authenticate: humanAuth });
    registerPoliciesRoutes(a, { ...(policies ? { service: policies.service } : {}), authenticate: humanAuth });
    registerInsuranceRoutes(a, { ...(insurance ? { service: insurance.service } : {}), authenticate: humanAuth });
    registerAuthorityRoutes(a, { ...(authorities ? { service: authorities.service } : {}), authenticate: humanAuth });
    registerProfilesRoutes(a, { ...(profiles ? { service: profiles.service } : {}), authenticate: humanAuth });
    registerAiHrRoutes(a, { ...(aiHr ? { service: aiHr.service } : {}), authenticate: humanAuth });
    registerCustomRoleRoutes(a, { ...(customRole ? { service: customRole.service } : {}), authenticate: humanAuth });
    registerIndustryRoutes(a, { ...(industry ? { service: industry.service } : {}), authenticate: humanAuth });
    registerSmallTeamRoutes(a, { enabled: isSmallTeamEnabled(process.env), ...(smallTeam ? { service: smallTeam.service } : {}), authenticate: humanAuth });
    registerLedgerRoutes(a, { ...(ledger ? { service: ledger.service } : {}), authenticate: humanAuth });
    registerSalesInvoicingRoutes(a, { ...(salesInvoicing ? { service: salesInvoicing.service } : {}), authenticate: humanAuth });
    registerProjectsRoutes(a, { ...(projects ? { service: projects.service } : {}), authenticate: humanAuth });
    registerPmoRoutes(a, { ...(pmo ? { service: pmo.service } : {}), authenticate: humanAuth });
    registerBudgetingRoutes(a, { ...(budgeting ? { service: budgeting.service } : {}), authenticate: humanAuth });
    registerRiskRoutes(a, { ...(risk ? { service: risk.service } : {}), authenticate: humanAuth });
    registerProcurementRoutes(a, { ...(procurement ? { service: procurement.service } : {}), authenticate: humanAuth });
    registerPrRoutes(a, { ...(prComms ? { service: prComms.service } : {}), authenticate: humanAuth });
    registerStrategyRoutes(a, { ...(strategy ? { service: strategy.service } : {}), authenticate: humanAuth });
    registerBoardRoutes(a, { ...(board ? { service: board.service } : {}), authenticate: humanAuth });
    registerPayrollRoutes(a, { ...(payroll ? { service: payroll.service } : {}), authenticate: humanAuth });
    registerControlsRoutes(a, { ...(controls ? { service: controls.service } : {}), authenticate: humanAuth });
    registerInternalAuditRoutes(a, { ...(internalAudit ? { service: internalAudit.service } : {}), authenticate: humanAuth });
    registerAgileRoutes(a, { ...(agile ? { service: agile.service } : {}), authenticate: humanAuth });
    registerServiceBillingRoutes(a, { ...(serviceBilling ? { service: serviceBilling.service } : {}), authenticate: humanAuth });
    registerChangeMgmtRoutes(a, { ...(changeMgmt ? { service: changeMgmt.service } : {}), authenticate: humanAuth });
    registerLeanSixsigmaRoutes(a, { ...(leanSixsigma ? { service: leanSixsigma.service } : {}), authenticate: humanAuth });
    registerIrRoutes(a, { ...(irW53 ? { service: irW53.service } : {}), authenticate: humanAuth });
    registerGroupRoutes(a, { ...(groupW53 ? { service: groupW53.service } : {}), authenticate: humanAuth });
    registerKmRoutes(a, { ...(kmW53 ? { service: kmW53.service } : {}), authenticate: humanAuth });
    registerFacilitiesRoutes(a, { ...(facilitiesW53 ? { service: facilitiesW53.service } : {}), authenticate: humanAuth });
    registerRndRoutes(a, { ...(rndW53 ? { service: rndW53.service } : {}), authenticate: humanAuth });
    registerBiRoutes(a, { ...(biW53 ? { service: biW53.service } : {}), authenticate: humanAuth });
    const inboundRegistry = new InboundWebhookRegistry();
    wireSmsDlr(inboundRegistry, process.env, channelCatalog.get('sms'));
    wireInboundWebhooks(a, process.env, pool, () => clock.now(), inboundRegistry);
    registerWebhookRoutes(a, { ...(webhooksW9 ? { service: webhooksW9.service } : {}), authenticate: humanAuth });
    registerKillSwitchRoute(a, {
      service: killSwitch,
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    registerFeatureSettingsRoutes(a, {
      service: featureSettings,
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'human' ? { id: canonicalActorId(who), role: who.role } : undefined;
      },
    });
    registerSystemStateRoute(a, {
      authenticate,
      clock,
      killSwitch,
      nightMode: async () => parseNightMode((await pool.query('SELECT value FROM instance_settings WHERE key = $1', ['night_mode'])).rows[0]?.value),
      outboxCounts: async () => {
        const r = await pool.query(
          'SELECT count(*) FILTER (WHERE dead_at IS NULL AND published_at IS NULL)::int AS pending, count(*) FILTER (WHERE dead_at IS NOT NULL)::int AS dead FROM outbox',
        );
        return { pending: r.rows[0]?.pending ?? 0, dead: r.rows[0]?.dead ?? 0 };
      },
      llmBudget: {
        dailyLimitPerAgent: Number(process.env['LLM_DAILY_LIMIT_PER_AGENT'] ?? 1000),
        usageToday: async () => {
          const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(clock.now());
          const r = await pool.query("SELECT key, count FROM rate_counters WHERE key LIKE 'llm:%:' || $1", [day]);
          return r.rows.map((row: { key: string; count: number }) => ({ agentId: row.key.split(':')[1] ?? '', calls: Number(row.count) }));
        },
      },
      breakers: () => breakerRegistry.snapshot(),
    });
    registerLlmBudgetRoute(a, { budget: llmBudget, authenticate: async (req) => {
      const who = await authenticate(req);
      return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
    } });
    registerWhistleRoutes(a, {
      store: new PgWhistleStore(sql),
      vault: new InstanceWhistleVault(vault, whistleKeys),
      audit,
      clock,
      authenticate,
      settings: whistleSettings,
    });
  },
  checks: {
    postgres: async () => {
      await pool.query('SELECT 1');
    },
    nats: async () => {
      if (nc.isClosed()) throw new Error('NATS zamknięty');
      await nc.flush();
    },
  },
});
app.addHook('onClose', () => telemetry.shutdown());

const queueLoop = setInterval(() => {
  void refreshQueueNight()
    .then(() => queueService.tick())
    .then(() => escalationService.tick())
    .catch((e) => logger.error(`kolejki: ${e instanceof Error ? e.message : String(e)}`));
}, 60_000);
queueLoop.unref();

if (workflow) {
  const workflowLoop = setInterval(() => {
    void workflow.runtime.tick().catch((e) => logger.error(`workflow: ${e instanceof Error ? e.message : String(e)}`));
  }, 30_000);
  workflowLoop.unref();
}

const port = Number(process.env['PORT'] ?? 3000);
await app.listen({ host: '0.0.0.0', port });
retentionJob.start();
notificationReleaseLoop.start();
webhookLoop?.start();
ksefExport?.loop.start();
erpImport?.loop.start();
await refreshQueueNight();
await queueService.rehydrate();

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    retentionJob.stop();
    notificationReleaseLoop.stop();
    webhookLoop?.stop();
    ksefExport?.loop.stop();
    erpImport?.loop.stop();
    clearInterval(queueLoop);
    void app.close().then(() => stopIntentDlq?.()).then(() => intentConsumer.stop()).then(() => nc.drain()).then(() => pool.end()).then(() => process.exit(0));
  });
}
export * from './internal-comm/index.js';

// M2-H2: ingest poczty przychodzacej (IMAP z M3-T04) wola ta funkcje; modele deterministyczne (M2-H3), zlosliwa tresc blokuje guardInput/schemat.
export const screenMail = createMailScreening({
  db: pool,
  audit,
  pipelineDeps: createMailModels(),
  ownDomains: (process.env['MAIL_OWN_DOMAINS'] ?? '').split(',').map((d) => d.trim()).filter(Boolean),
  executives: (process.env['MAIL_EXECUTIVES'] ?? '').split(',').map((d) => d.trim()).filter(Boolean),
  actorId: process.env['ACOS_SYSTEM_ACTOR_ID'] ?? '00000000-0000-4000-8000-000000000001',
});
