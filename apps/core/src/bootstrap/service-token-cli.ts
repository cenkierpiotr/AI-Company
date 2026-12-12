import { readFileSync } from 'node:fs';
import { SystemClock } from '@acos/contracts';
import { SopsAgeSecretStore } from '@acos/crypto';
import pg from 'pg';
import { PgAuditSink } from '../audit/append.js';
import { ensureAuditKey, ensureKek, ensureSecretKey } from '../audit/ensure-key.js';
import { API_TOKEN_KEY_NAME, TokenService } from '../auth/tokens.js';
import { resolveRuntimeDbConfig } from '../db-runtime.js';
import { issueServiceToken } from './service-token.js';

// Uzycie (w kontenerze core): AGENT_ID=<uuid> node dist/bootstrap/service-token-cli.js
// Na stdout trafia WYLACZNIE token (instalator zapisuje go do sekretu agent_service_token); komunikaty na stderr.
// Zmienne: AGENT_ID (wymagane), ACOS_SERVICE_TOKEN_TTL_DAYS (domyslnie 365), plus POSTGRES_*, SECRETS_*.
const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`Brak zmiennej ${n}`);
  return v;
};
const days = Number(process.env['ACOS_SERVICE_TOKEN_TTL_DAYS'] ?? '365');
if (!Number.isFinite(days) || days < 1 || days > 3650) throw new Error('ACOS_SERVICE_TOKEN_TTL_DAYS musi byc z zakresu 1-3650');

const dbCfg = resolveRuntimeDbConfig(process.env, (f) => readFileSync(need(f), 'utf8').trim());
const pool = new pg.Pool({ host: dbCfg.host, user: dbCfg.user, database: dbCfg.database, password: dbCfg.password, max: 2 });
try {
  const secrets = new SopsAgeSecretStore({
    filePath: need('SECRETS_FILE'),
    ageRecipient: need('SECRETS_AGE_RECIPIENT'),
    ageKeyFile: need('SECRETS_AGE_KEY_FILE'),
  });
  const clock = new SystemClock();
  await ensureAuditKey(secrets, pool);
  await ensureKek(secrets, pool);
  await ensureSecretKey(secrets, API_TOKEN_KEY_NAME);
  const token = await issueServiceToken(
    { pool, audit: new PgAuditSink({ pool, secrets, clock }), tokens: new TokenService({ secrets, clock }) },
    {
      agentId: need('AGENT_ID'),
      ttlSec: Math.round(days * 86_400),
      systemActorId: process.env['ACOS_SYSTEM_ACTOR_ID'] ?? '00000000-0000-4000-8000-000000000001',
    },
  );
  console.error(`issue-service-token: wydano token serwisowy dla agenta ${need('AGENT_ID')} (TTL ${days} dni)`);
  process.stdout.write(`${token}\n`);
} finally {
  await pool.end();
}
