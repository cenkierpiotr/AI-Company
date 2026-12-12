import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { SubjectKeys, SopsAgeSecretStore } from '@acos/crypto';
import { SystemClock } from '@acos/contracts';
import { AgentIdentityRepo, PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo, createClient } from '@acos/db';
import { resolveRuntimeDbConfig, runtimeDbUrl } from '../db-runtime.js';
import { ensureKek } from '../audit/ensure-key.js';
import { seedIdentities, type IdentitySeedPort } from './seed.js';
import { generateIdentities } from './seed-data.js';

// Uzycie: node dist/agent-identity/seed-cli.js [--count 1000] [--genders-out genders.json] [--dry-run]
// Env jak w core: POSTGRES_HOST, POSTGRES_USER, POSTGRES_DB, POSTGRES_PASSWORD_FILE, SECRETS_FILE, SECRETS_AGE_RECIPIENT, SECRETS_AGE_KEY_FILE.
// Idempotentny (agent-0001..agent-NNNN, istniejace pomijane). --dry-run: tylko generacja i kontrola unikalnosci, bez bazy.
function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Brak zmiennej ${name}`);
  return v;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (k: string): string | undefined => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const count = Number(arg('--count') ?? 1000);
  if (!Number.isInteger(count) || count < 1 || count > 9999) throw new Error('--count musi być liczbą całkowitą 1..9999.');
  const outPath = arg('--genders-out') ?? 'genders.json';
  const identities = generateIdentities(count);
  if (argv.includes('--dry-run')) {
    const k = identities.filter((i) => i.gender === 'K').length;
    console.log(`dry-run: ${identities.length} tożsamości (K=${k}, M=${identities.length - k}), style unikalne wg progu produkcyjnego.`);
    return;
  }
  const secrets = new SopsAgeSecretStore({
    filePath: requireEnv('SECRETS_FILE'),
    ageRecipient: requireEnv('SECRETS_AGE_RECIPIENT'),
    ageKeyFile: requireEnv('SECRETS_AGE_KEY_FILE'),
  });
  const sql = createClient(runtimeDbUrl(resolveRuntimeDbConfig(process.env, (f) => readFileSync(requireEnv(f), 'utf8').trim())));
  await ensureKek(secrets, { query: async (t) => ({ rows: [...(await sql.unsafe(t))] }) });
  const clock = new SystemClock();
  const logger = { debug: () => undefined, info: () => undefined, warn: (m: string) => console.warn(m), error: (m: string) => console.error(m) };
  const vault = new PiiVaultRepo(
    sql,
    new SubjectKeys({ secrets, repo: new PgSubjectKeyRepo(sql), shredLog: new PgShredLogSink(sql), logger, now: () => clock.now() }),
  );
  const repo = new AgentIdentityRepo(sql, vault);
  const port: IdentitySeedPort = {
    async find(agentUuid) {
      const [r] = await sql<{ id: string; has_profile: boolean }[]>`
        SELECT i.id, EXISTS (SELECT 1 FROM agent_profile_versions v WHERE v.identity_id = i.id) AS has_profile
        FROM agent_identities i WHERE i.agent_id = ${agentUuid}`;
      return r ? { id: r.id, hasProfile: r.has_profile } : undefined;
    },
    async ensureAgent(agentUuid) {
      await sql`INSERT INTO people (id, kind) VALUES (${agentUuid}, 'agent') ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO agent_worker_profiles (agent_id) VALUES (${agentUuid}) ON CONFLICT DO NOTHING`;
    },
    create: (input) => repo.create(input),
    addProfileVersion: (id, p) => repo.addProfileVersion(id, p, 'identities-seed'),
  };
  try {
    const rep = await seedIdentities(port, count, (d, t) => console.log(`postęp ${d}/${t}`), identities);
    await writeFile(outPath, JSON.stringify(rep.genders, null, 1));
    console.log(`utworzone=${rep.created} pominięte=${rep.skipped} profile=${rep.profilesAdded} genders=${outPath} (${Object.keys(rep.genders).length} wpisów)`);
  } finally {
    await sql.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
