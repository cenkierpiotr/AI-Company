import { readFileSync } from 'node:fs';
import { SystemClock } from '@acos/contracts';
import { SopsAgeSecretStore } from '@acos/crypto';
import { ensureAuditKey, ensureKek } from '../audit/ensure-key.js';
import pg from 'pg';
import { PgAuditSink } from '../audit/append.js';
import { bootstrapAdmin } from './admin.js';
import { resolveRuntimeDbConfig } from '../db-runtime.js';

// Uzycie (w kontenerze core): node dist/bootstrap/admin-cli.js
// Zmienne: ACOS_BOOTSTRAP_ADMIN_LOGIN (wymagane), ACOS_BOOTSTRAP_ADMIN_PASSWORD_FILE (opcjonalnie; brak = haslo
// jednorazowe wypisane na stdout), plus standardowe POSTGRES_*, SECRETS_*. Idempotentne.
const need = (n: string): string => {
  const v = process.env[n];
  if (!v) throw new Error(`Brak zmiennej ${n}`);
  return v;
};

// Login aplikacyjny (acos_app) gdy ustawiony ACOS_DB_APP_USER; sekret superusera nie jest montowany do core.
const dbCfg = resolveRuntimeDbConfig(process.env, (f) => readFileSync(need(f), 'utf8').trim());
const pool = new pg.Pool({ host: dbCfg.host, user: dbCfg.user, database: dbCfg.database, password: dbCfg.password, max: 2 });
try {
  const secrets = new SopsAgeSecretStore({
    filePath: need('SECRETS_FILE'),
    ageRecipient: need('SECRETS_AGE_RECIPIENT'),
    ageKeyFile: need('SECRETS_AGE_KEY_FILE'),
  });
  await ensureAuditKey(secrets, pool);
  await ensureKek(secrets, pool);
  const pwFile = process.env['ACOS_BOOTSTRAP_ADMIN_PASSWORD_FILE'];
  const r = await bootstrapAdmin(
    { pool, audit: new PgAuditSink({ pool, secrets, clock: new SystemClock() }) },
    {
      login: need('ACOS_BOOTSTRAP_ADMIN_LOGIN'),
      ...(pwFile ? { password: readFileSync(pwFile, 'utf8').trim() } : {}),
      systemActorId: process.env['ACOS_SYSTEM_ACTOR_ID'] ?? '00000000-0000-4000-8000-000000000001',
    },
  );
  if (r.status === 'exists') console.log(`bootstrap-admin: administrator juz istnieje (${r.adminCount}), nic nie zmieniono.`);
  else {
    console.log(`bootstrap-admin: utworzono konto admin "${r.login}" (id ${r.accountId}).`);
    if (r.generatedPassword) console.log(`bootstrap-admin: haslo jednorazowe (zapisz teraz, nie bedzie powtorzone): ${r.generatedPassword}`);
  }
} finally {
  await pool.end();
}
