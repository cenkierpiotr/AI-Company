import { readFileSync } from 'node:fs';
import { SystemClock } from '@acos/contracts';
import { natsAuthFromEnv } from '@acos/core/bus/nats-auth';
import { parseNightMode } from '@acos/core/settings/night-mode';
import { connect } from 'nats';
import pg from 'pg';
import pino from 'pino';
import { HttpStepReporter, McpToolClient } from './clients.js';
import { writeHeartbeat } from './heartbeat.js';
import { PgDpaRegistry } from './llm/dpa-registry.js';
import { createWorkerLlmFromEnv } from './llm/http-gateway.js';
import { PgTaskStore } from './task-store.js';
import { Worker } from './worker.js';

const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`Brak zmiennej ${n}`);
  return v;
};
const secret = (envName: string): string => readFileSync(need(envName), 'utf8').trim();

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', redact: { paths: ['token', '*.token', 'authorization', '*.authorization', 'headers.authorization', 'password', '*.password', 'secret', '*.secret'], censor: '[REDACTED]' } }, pino.destination(2));
const nc = await connect({ servers: need('NATS_URL'), ...natsAuthFromEnv(process.env, secret), maxReconnectAttempts: -1, reconnectTimeWait: 2000 });
const clock = new SystemClock();
const file = process.env['HEARTBEAT_FILE'] ?? '/tmp/heartbeat';
const beat = (): void => {
  if (!nc.isClosed()) writeHeartbeat(file, clock);
};
beat();
const heartbeat = setInterval(beat, 10_000);

const agentId = need('AGENT_ID');
const coreUrl = need('CORE_URL');
const token = secret('AGENT_SERVICE_TOKEN_FILE');
const pool = new pg.Pool({
  host: need('POSTGRES_HOST'),
  // P1-3 / P1-A: z ACOS_DB_WORKER_USER worker laczy sie rola app_worker z OSOBNYM hasłem (ACOS_DB_WORKER_PASSWORD_FILE),
  // bez dostepu do sekretu loginu app_rw. Bez workera-loginu (dev/testy) zostaje dawna sciezka.
  user: process.env['ACOS_DB_WORKER_USER'] || process.env['ACOS_DB_APP_USER'] || need('POSTGRES_USER'),
  database: need('POSTGRES_DB'),
  password: process.env['ACOS_DB_WORKER_USER']
    ? secret('ACOS_DB_WORKER_PASSWORD_FILE')
    : process.env['ACOS_DB_APP_USER']
      ? secret('ACOS_DB_APP_PASSWORD_FILE')
      : secret('POSTGRES_PASSWORD_FILE'),
  max: 3,
});
pool.on('error', (err) => logger.error({ err: err.message }, 'pg pool'));

const worker = new Worker({
  store: new PgTaskStore(pool, agentId),
  llm: createWorkerLlmFromEnv(process.env, clock, {
    // B5: potwierdzenie DPA z rejestru processors w bazie; W2: wywolania LLM najpierw przez brame rdzenia.
    dpa: new PgDpaRegistry(pool),
    core: { baseUrl: coreUrl, token, agentId },
    onFallback: (m) => logger.warn(m),
  }),
  tools: new McpToolClient(coreUrl, token),
  steps: new HttpStepReporter(coreUrl, token),
  clock,
  logger: logger.child({ agentId }),
  nightMode: async () => {
    const r = await pool.query('SELECT value FROM instance_settings WHERE key = $1', ['night_mode']);
    return parseNightMode(r.rows[0]?.value);
  },
  maxSteps: 10,
  agentId,
  halt: async (id) => {
    const k = await pool.query(
      `SELECT scope FROM kill_switches WHERE released_at IS NULL AND (scope = 'global' OR (scope = 'agent' AND target_id = $1)) LIMIT 1`,
      [id],
    );
    if (k.rows[0]) return `kill switch ${String(k.rows[0].scope)}`;
    const a = await pool.query('SELECT status FROM agents WHERE id = $1', [id]);
    const st = a.rows[0]?.status as string | undefined;
    return st === 'active' ? null : `agent ${st ?? 'nieznany'}`;
  },
});

let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    stopping = true;
    clearInterval(heartbeat);
  });
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
while (!stopping) {
  try {
    const r = await worker.tick();
    if (r !== 'processed') await sleep(r === 'quiet' ? 60_000 : r === 'halted' ? 5_000 : 2_000);
  } catch (e) {
    logger.error({ err: e instanceof Error ? e.message : String(e) }, 'błąd pętli workera');
    await sleep(5_000);
  }
}
await pool.end();
await nc.drain();
process.exit(0);
