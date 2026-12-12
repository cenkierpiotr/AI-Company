import { createError, toHttp, type ActionableError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Clock } from '@acos/contracts';
import type { Identity } from '../auth/tokens.js';
import { isQuietHours, type NightModeSettings } from '../settings/night-mode.js';
import type { KillSwitchService } from '../safety/kill-switch.js';

export interface OutboxCounts {
  pending: number;
  dead: number; // DLQ: pozycje dead_at IS NOT NULL
}

export interface LlmUsageToday {
  agentId: string;
  calls: number;
}

/** Porty stanu systemu: aplikacja wstryfikuje implementacje (Postgres, NATS). */
export interface SystemStatePorts {
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
  clock: Clock;
  killSwitch: KillSwitchService;
  // Ustawienie night_mode z instance_settings; undefined = brak wpisu.
  nightMode(): Promise<NightModeSettings | undefined>;
  outboxCounts(): Promise<OutboxCounts>;
  llmBudget: {
    dailyLimitPerAgent: number;
    // Zużycie bieżącego dnia (klucze llm:<agent>:<dzień Europe/Warsaw>).
    usageToday(): Promise<LlmUsageToday[]>;
  };
  // Breakery: [{name, open}] dla zarejestrowanych nazw.
  breakers(): Promise<Array<{ name: string; open: boolean }>>;
}

export interface SystemStateView {
  outbox: OutboxCounts;
  kill_switch: { active: Array<{ scope: string; target_id: string | null }> };
  night_mode: { enabled: boolean; start: string | null; end: string | null; tz: string | null; active: boolean };
  llm: { daily_limit_per_agent: number; usage_today: Array<{ agent_id: string; calls: number }> };
  breakers: Array<{ name: string; open: boolean }>;
}

/**
 * GET /api/v1/system/state: panel stanu (outbox+DLQ, kill-switch, cisza nocna wg TZ z ustawień,
 * budżet LLM, breakery). Widok read-only dla zalogowanych ludzi; reason kill-switcha NIGDY nie
 * wraca (wolny tekst, ryzyko PII; pozostaje w store i w HMAC audytu).
 */
export function registerSystemStateRoute(app: FastifyInstance, deps: SystemStatePorts): void {
  app.get('/api/v1/system/state', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    }
    if (who.kind !== 'human') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Panel stanu jest dostępny tylko dla ludzi.', correlation_id: cid }));
    }

    const now = deps.clock.now();
    const [outbox, activeKills, night, usage, breakers] = await Promise.all([
      deps.outboxCounts(),
      deps.killSwitch.active(),
      deps.nightMode(),
      deps.llmBudget.usageToday(),
      deps.breakers(),
    ]);
    const view: SystemStateView = {
      outbox,
      kill_switch: {
        // Bez reason (PII): tylko identyfikatory aktywnych switchy.
        active: activeKills.map((r) => ({ scope: r.scope, target_id: r.targetId })),
      },
      night_mode: night
        ? { enabled: night.enabled, start: night.start, end: night.end, tz: night.tz, active: isQuietHours(now, night) }
        : { enabled: false, start: null, end: null, tz: null, active: false },
      llm: {
        daily_limit_per_agent: deps.llmBudget.dailyLimitPerAgent,
        usage_today: usage.map((u) => ({ agent_id: u.agentId, calls: u.calls })),
      },
      breakers,
    };
    return reply.code(200).send(view);
  });
}

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}
