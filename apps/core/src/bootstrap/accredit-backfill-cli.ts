import { readFileSync } from 'node:fs';
import { SystemClock } from '@acos/contracts';
import { SopsAgeSecretStore } from '@acos/crypto';
import pg from 'pg';
import { PgAuditSink } from '../audit/append.js';
import { ensureAuditKey, ensureKek } from '../audit/ensure-key.js';
import { backfillAccreditations, isAutoAccreditEnabled, PgAutoAccreditStore, pgAutoAccreditUnit } from '../agents/auto-accreditation.js';
import { resolveRuntimeDbConfig } from '../db-runtime.js';
import { FeatureSettingsService } from '../settings/feature-service.js';
import { PgFeatureStore } from '../settings/feature-store.js';

// Backfill auto-akredytacji dla istniejacych aktywnych agentow (te same reguly co przy aktywacji: nie-critical, aktywne skille, idempotentnie).
// Uzycie (kontener core): node dist/bootstrap/accredit-backfill-cli.js --actor <user_accounts.id lub login> [--dry-run]
// Wymaga wlaczonego przelacznika auto_accreditation (feature_settings) i ACOS_AUTO_ACCREDIT != 0 (OFF = nic nie robi). Zmienne DB/SECRETS jak w admin-cli.
const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`Brak zmiennej ${n}`);
  return v;
};
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const dry = process.argv.includes('--dry-run');
const actorArg = arg('--actor');
if (!actorArg) throw new Error('Podaj --actor <user_accounts.id lub login> (konto czlowieka, ktore zostanie wpisane jako accredited_by).');

const dbCfg = resolveRuntimeDbConfig(process.env, (f) => readFileSync(need(f), 'utf8').trim());
const pool = new pg.Pool({ host: dbCfg.host, user: dbCfg.user, database: dbCfg.database, password: dbCfg.password, max: 2 });
try {
  const acc = await pool.query(`SELECT id FROM user_accounts WHERE is_active AND (id::text = $1 OR login = $1)`, [actorArg]);
  if (acc.rows.length !== 1) throw new Error(`Nie znaleziono dokladnie jednego aktywnego konta dla "${actorArg}".`);
  const actorId = String(acc.rows[0]?.['id']);
  const enabled = await isAutoAccreditEnabled(process.env, new FeatureSettingsService(new PgFeatureStore(pool), { append: async () => undefined }, new SystemClock(), { ttlMs: 0 }));
  if (!enabled) {
    console.log('accredit-backfill: auto-akredytacja wylaczona (przelacznik auto_accreditation w panelu ustawien albo ACOS_AUTO_ACCREDIT=0), nic nie zrobiono.');
  } else if (dry) {
    const store = new PgAutoAccreditStore(pool);
    for (const id of await store.activeAgentIds()) {
      const a = await store.findAgent({ agentId: id });
      const have = new Set((await pool.query('SELECT skill_id FROM agent_accreditations WHERE agent_id = $1', [id])).rows.map((r) => String(r['skill_id'])));
      const todo = a && a.riskClass !== 'critical' ? (await store.activeSkillIds(a.skillIds)).filter((s) => !have.has(s)) : [];
      console.log(`accredit-backfill (dry-run): agent ${id} risk=${a?.riskClass} do nadania: ${todo.length}`);
    }
  } else {
    const secrets = new SopsAgeSecretStore({ filePath: need('SECRETS_FILE'), ageRecipient: need('SECRETS_AGE_RECIPIENT'), ageKeyFile: need('SECRETS_AGE_KEY_FILE') });
    await ensureAuditKey(secrets, pool);
    await ensureKek(secrets, pool);
    const clock = new SystemClock();
    const audit = new PgAuditSink({ pool, secrets, clock });
    const deps = { enabled, audit, clock, unit: pgAutoAccreditUnit(pool), listAgents: () => new PgAutoAccreditStore(pool).activeAgentIds() };
    const r = await backfillAccreditations(deps, { actorId, correlationId: 'accredit-backfill' });
    console.log(`accredit-backfill: agentow ${r.agents}, nadano akredytacji ${r.granted}, statusy ${JSON.stringify(r.byStatus)}`);
  }
} finally {
  await pool.end();
}
