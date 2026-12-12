import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { isImageAiMetadataEnabled } from './image-label.js';
import { importPhotos, parseManifest, type ImportFs, type ImportIdentity, type PhotoGender } from './import.js';
import { PgPhotoStore } from './pg-store.js';

// Uzycie: node dist/identity-photo/import-cli.js --manifest <photos-manifest.json> --photos <katalog> [--genders <mapa.json>] [--report <plik.json>]
// Env: DATABASE_URL, ACOS_PHOTO_ASSET_DIR. Idempotentny; nadmiarowe zdjecia zostaja pula zapasowa (status "pool" w raporcie).
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const arg = (k: string): string | undefined => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const dbUrl = process.env['DATABASE_URL'];
  const assetDir = process.env['ACOS_PHOTO_ASSET_DIR'];
  const manifestPath = arg('--manifest');
  const photosDir = arg('--photos');
  if (!dbUrl || !assetDir || !manifestPath || !photosDir) {
    throw new Error('Wymagane: DATABASE_URL, ACOS_PHOTO_ASSET_DIR oraz --manifest i --photos.');
  }
  const manifest = parseManifest(JSON.parse(await readFile(manifestPath, 'utf8')));
  const genders = arg('--genders') ? (JSON.parse(await readFile(arg('--genders') as string, 'utf8')) as Record<string, PhotoGender>) : {};
  const fs: ImportFs = {
    readFile: (p) => readFile(p),
    async copyIn(src, destRel, sha) {
      const dest = join(assetDir, destRel);
      try {
        await stat(dest);
        if (createHash('sha256').update(await readFile(dest)).digest('hex') === sha) return false;
      } catch {
        // brak pliku docelowego
      }
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(src, dest);
      return true;
    },
    async writeIn(destRel, bytes, sha) {
      const dest = join(assetDir, destRel);
      try {
        await stat(dest);
        if (createHash('sha256').update(await readFile(dest)).digest('hex') === sha) return false;
      } catch {
        // brak pliku docelowego
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, bytes);
      return true;
    },
  };
  const pool = new pg.Pool({ connectionString: dbUrl });
  try {
    const r = await pool.query(
      `SELECT i.id, EXISTS (SELECT 1 FROM agent_photos p WHERE p.identity_id = i.id AND p.status IN ('ready', 'requested')) AS has_photo
       FROM agent_identities i ORDER BY i.created_at, i.id`,
    );
    const identities: ImportIdentity[] = r.rows.map((row) => {
      const id = row['id'] as string;
      const g = genders[id];
      return { id, hasPhoto: row['has_photo'] === true, ...(g ? { gender: g } : {}) };
    });
    const rep = await importPhotos({ store: new PgPhotoStore(pool), fs, photosDir, labelImages: isImageAiMetadataEnabled(process.env) }, manifest, identities);
    console.log(`przydzielone=${rep.assigned} juz_zaimportowane=${rep.alreadyImported} pula=${rep.pool} brak_pliku=${rep.missingFile} tozsamosci=${identities.length}`);
    const reportPath = arg('--report');
    if (reportPath) await writeFile(reportPath, JSON.stringify(rep, null, 1));
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
