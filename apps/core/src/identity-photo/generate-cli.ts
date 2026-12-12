import { InMemorySecretStore } from '@acos/crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { generateRolePhotos, planRolePhotos } from './generate.js';
import { OmniusClient } from './omnius-client.js';
import { PgPhotoStore } from './pg-store.js';
import { ENGINE_SECRET_NAME } from './signature.js';

// Uzycie: node dist/identity-photo/generate-cli.js [--apply] --agents <katalog> --identities <mapa.json>
// Bez --apply tylko lista planu (dry-run). Sekret Omniusa z env ENGINE_WEBHOOK_SECRET (nigdy nie jest wypisywany).
// Env: ACOS_PHOTO_WEBHOOK_URL (publiczny adres webhooka), OMNIUS_BASE_URL (opcjonalnie), DATABASE_URL.
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (k: string): string | undefined => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const plans = planRolePhotos(arg('--agents') ?? 'agents');
  if (!argv.includes('--apply')) {
    for (const p of plans) console.log(`${p.name}\t${p.roleHint}`);
    console.log(`dry-run: ${plans.length} rol (uzyj --apply, by zlecic generowanie przez Omnius)`);
    return;
  }
  const secret = process.env['ENGINE_WEBHOOK_SECRET'];
  const webhookUrl = process.env['ACOS_PHOTO_WEBHOOK_URL'];
  const dbUrl = process.env['DATABASE_URL'];
  const mapFile = arg('--identities');
  if (!secret || !webhookUrl || !dbUrl || !mapFile) {
    throw new Error('Wymagane: ENGINE_WEBHOOK_SECRET, ACOS_PHOTO_WEBHOOK_URL, DATABASE_URL oraz --identities <plik.json>.');
  }
  const secrets = new InMemorySecretStore();
  await secrets.set(ENGINE_SECRET_NAME, Buffer.from(secret));
  const base = process.env['OMNIUS_BASE_URL'];
  const client = new OmniusClient({ secrets, webhookUrl, ...(base ? { baseUrl: base } : {}) });
  const pool = new pg.Pool({ connectionString: dbUrl });
  try {
    const ids = JSON.parse(readFileSync(mapFile, 'utf8')) as Record<string, string>;
    const res = await generateRolePhotos({ client, store: new PgPhotoStore(pool) }, plans, ids);
    for (const r of res) console.log(`${r.name}\t${r.status}\t${r.jobId ?? '-'}`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
