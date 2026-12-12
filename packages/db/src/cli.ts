import { readFileSync } from 'node:fs';
import { createClient } from './client.js';
import { migrate } from './migrate.js';
import { provisionAppLogin } from './roles.js';
import { registerServiceAgent } from './service-agent.js';

// Migracje i provisioning rol ZAWSZE na adresie admina: ACOS_DB_ADMIN_URL, potem DATABASE_URL,
// a w kontenerze bez nich z POSTGRES_* (konto wlasciciela schematu).
function adminUrl(): string | undefined {
  const e = process.env;
  if (e['ACOS_DB_ADMIN_URL']) return e['ACOS_DB_ADMIN_URL'];
  if (e['DATABASE_URL']) return e['DATABASE_URL'];
  if (e['POSTGRES_HOST'] && e['POSTGRES_USER'] && e['POSTGRES_DB'] && e['POSTGRES_PASSWORD_FILE']) {
    const pw = readFileSync(e['POSTGRES_PASSWORD_FILE'], 'utf8').trim();
    return `postgres://${encodeURIComponent(e['POSTGRES_USER'])}:${encodeURIComponent(pw)}@${e['POSTGRES_HOST']}/${e['POSTGRES_DB']}`;
  }
  return undefined;
}

const cmd = process.argv[2] ?? 'migrate';
const sql = createClient(adminUrl());
try {
  if (cmd === 'migrate') {
    console.log(JSON.stringify(await migrate(sql)));
  } else if (cmd === 'provision-app-role') {
    const user = process.env['ACOS_DB_APP_USER'];
    const file = process.env['ACOS_DB_APP_PASSWORD_FILE'];
    if (!user || !file) throw new Error('Wymagane ACOS_DB_APP_USER i ACOS_DB_APP_PASSWORD_FILE');
    await provisionAppLogin(sql, user, readFileSync(file, 'utf8').trim());
    // P1-3 / P1-A: osobny login workera (rola app_worker, bez zapisu do processors) z OSOBNYM sekretem
    // ACOS_DB_WORKER_PASSWORD_FILE (haslo workera nie moze byc haslem app_rw).
    const workerUser = process.env['ACOS_DB_WORKER_USER'];
    if (workerUser) {
      const workerFile = process.env['ACOS_DB_WORKER_PASSWORD_FILE'];
      if (!workerFile) throw new Error('ACOS_DB_WORKER_USER wymaga ACOS_DB_WORKER_PASSWORD_FILE (osobny sekret workera)');
      const workerPw = readFileSync(workerFile, 'utf8').trim();
      if (workerPw === readFileSync(file, 'utf8').trim()) throw new Error('Haslo workera musi roznic sie od hasla loginu aplikacyjnego');
      await provisionAppLogin(sql, workerUser, workerPw, 'app_worker');
    }
    console.log(JSON.stringify({ provisioned: user, ...(workerUser ? { provisionedWorker: workerUser } : {}) }));
  } else if (cmd === 'register-service-agent') {
    const id = process.env['AGENT_ID'];
    if (!id) throw new Error('Wymagane AGENT_ID');
    const r = await registerServiceAgent(
      {
        begin: (fn) =>
          sql.begin((t) => fn(async (text, params) => (await t.unsafe(text, (params ?? []) as never[])) as unknown as Array<Record<string, unknown>>)),
      },
      id,
    );
    console.log(JSON.stringify({ serviceAgent: id, status: r }));
  } else {
    throw new Error(`Nieznana komenda: ${cmd} (migrate | provision-app-role | register-service-agent)`);
  }
} finally {
  await sql.end();
}
