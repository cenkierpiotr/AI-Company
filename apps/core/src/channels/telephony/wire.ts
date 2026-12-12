import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuditSink, Clock } from '@acos/contracts';
import { instrumentSink, type TelephonyMetrics } from '../../metrics/telephony-metrics.js';
import type { Queryable } from '../../safety/counter-store.js';
import type { KillSwitchService } from '../../safety/kill-switch.js';
import { syncChannelRows, type DispatchActor } from '../dispatcher.js';
import type { DraftVault } from '../pg-drafts.js';
import { createProductionChannelDispatcher } from '../production.js';
import type { ChannelRegistry } from '../registry.js';
import { AuditEventSink } from './audit-sink.js';
import { registerTelephonyAdapters } from './from-env.js';
import { PgRecipientResolver, type PhoneVault } from './pg-resolver.js';
import { registerChannelTelephonyRoutes } from './routes.js';
import { PgOptOutRecorder } from './sinks.js';

export type TelephonyRunMode = 'draft' | 'live';
type Env = Record<string, string | undefined>;

// ACOS_TELEPHONY_MODE: tylko jawne "live" wlacza wysylke; kazda inna wartosc (w tym brak) = draft.
// Live wymaga tez niepustej ACOS_TELEPHONY_ALLOWED_HOSTS (SSRF); bez niej wracamy do draftu.
export function parseTelephonyMode(env: Env): TelephonyRunMode {
  const hosts = (env['ACOS_TELEPHONY_ALLOWED_HOSTS'] ?? '').split(',').some((h) => h.trim() !== '');
  return env['ACOS_TELEPHONY_MODE'] === 'live' && hosts ? 'live' : 'draft';
}

// Sekret HMAC webhooka kanalu z env: ACOS_TELEPHONY_WEBHOOK_SECRET_<KOD_KANALU> (wielkie litery, '-' na '_').
export function webhookSecretFromEnv(env: Env, channel: string): string | undefined {
  const v = env[`ACOS_TELEPHONY_WEBHOOK_SECRET_${channel.toUpperCase().replace(/-/g, '_')}`];
  return v && v !== '' ? v : undefined;
}

export interface TelephonyBootDeps {
  app: FastifyInstance;
  env: Env;
  db: Queryable;
  vault: DraftVault & PhoneVault;
  registry: ChannelRegistry;
  killSwitch: KillSwitchService;
  audit: AuditSink;
  clock: Clock;
  metrics?: TelephonyMetrics;
  authenticate: (req: FastifyRequest) => Promise<DispatchActor | undefined>;
}

// Podpina trasy SIP/SMS (D-03) z produkcyjnym dispatcherem. Rejestruje adaptery (fake poza trybem live),
// zwraca promise synchronizacji wierszy channels (FK channel_dispatches).
export function registerTelephonyProduction(d: TelephonyBootDeps): { mode: TelephonyRunMode; ready: Promise<void> } {
  const mode = parseTelephonyMode(d.env);
  const resolver = new PgRecipientResolver(d.db, d.vault);
  const wiring = registerTelephonyAdapters(d.registry, resolver, mode === 'live' ? d.env : { ...d.env, ACOS_TELEPHONY_MODE: 'draft' }, d.clock, d.metrics);
  const dispatcher = createProductionChannelDispatcher({
    db: d.db,
    vault: d.vault,
    registry: d.registry,
    killSwitch: d.killSwitch,
    audit: d.audit,
    clock: d.clock,
    live: mode === 'live',
  });
  registerChannelTelephonyRoutes(d.app, {
    dispatcher,
    registry: d.registry,
    sink: d.metrics ? instrumentSink(new AuditEventSink(d.audit), d.metrics) : new AuditEventSink(d.audit),
    optOuts: new PgOptOutRecorder(d.db),
    resolver,
    callParsers: wiring.callParsers,
    smsParsers: wiring.smsParsers,
    webhookSecret: (c) => webhookSecretFromEnv(d.env, c),
    authenticate: d.authenticate,
    clock: d.clock,
    dlrRequireSignature: d.env['ACOS_DLR_REQUIRE_SIGNATURE'] === '1',
  });
  return { mode, ready: syncChannelRows(d.db, d.registry) };
}
