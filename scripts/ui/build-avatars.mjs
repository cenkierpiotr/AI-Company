// Buduje zoptymalizowane portrety AI: assets/agent-photos/*.jpg -> apps/web/public/ui/avatars/pNNNN-{96,192}.webp
// oraz apps/web/src/ui/avatar-pool.gen.ts (indeksy K/M). Uruchom: nice -n 19 node scripts/ui/build-avatars.mjs
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const sharp = require(process.env.SHARP_PATH ?? 'sharp');
sharp.concurrency(1);
const root = new URL('../../', import.meta.url).pathname;
const src = join(root, 'assets/agent-photos');
const out = join(root, 'apps/web/public/ui/avatars');
mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) rmSync(join(out, f));
const manifest = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'));
const F = [], M = [], age = {};
let i = 0;
for (const m of manifest) {
  const n = Number(m.id.slice(1));
  for (const s of [96, 192]) await sharp(join(src, `${m.id}.jpg`)).resize(s, s, { fit: 'cover', position: 'attention' }).webp({ quality: s === 96 ? 70 : 74, effort: 4 }).toFile(join(out, `${m.id}-${s}.webp`));
  (m.gender === 'K' ? F : M).push(n);
  age[n] = m.age;
  if (++i % 100 === 0) console.log(i);
}
const ranges = (a) => JSON.stringify(a);
writeFileSync(join(root, 'apps/web/src/ui/avatar-pool.gen.ts'), `// Wygenerowane przez scripts/ui/build-avatars.mjs. Nie edytować ręcznie.\n// Numery portretów (pNNNN) wg płci z assets/agent-photos/manifest.json.\nexport const POOL_FEMALE: readonly number[] = ${ranges(F)};\nexport const POOL_MALE: readonly number[] = ${ranges(M)};\nexport const POOL_SIZE = ${manifest.length};\n`);
console.log('gotowe', manifest.length, F.length, M.length);
