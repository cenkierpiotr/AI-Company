// Uruchomienie nagrań: E2E_PASSWORD=... E2E_CHROMIUM=/usr/bin/chromium E2E_SEED_COMPANY=1 E2E_PORT=3101 pnpm --filter @acos/web e2e:server
// a następnie: node --experimental-strip-types tests/e2e/marketing/run.ts [id-filmu ...]
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAPTIONS } from './captions.ts';
import { FILMS } from './films.ts';
import { launch, recordFilm, recordPortrait, SCREENS } from './lib.ts';

if (!process.env['E2E_PASSWORD']) throw new Error('Ustaw E2E_PASSWORD');
const portrait = process.argv.includes('--portrait');
const only = process.argv.slice(2).filter((x) => !x.startsWith('--'));
const browser = await launch();
let total = 0;
let videos = 0;
for (const f of FILMS.filter((x) => only.length === 0 || only.includes(x.id))) {
  process.stdout.write(`Film ${f.id}${portrait ? ' (pion)' : ''}\n`);
  if (portrait) {
    if (await recordPortrait(browser, f)) videos += 1;
    continue;
  }
  const r = await recordFilm(browser, f);
  total += r.shots;
  if (r.video) videos += 1;
}
await browser.close();
if (portrait) {
  process.stdout.write(`Nagrań pionowych: ${videos}\n`);
  process.exit(0);
}

// INDEX.md: same opisy (bez obrazów), commitowalny.
mkdirSync(SCREENS, { recursive: true });
const lines = ['# Indeks zrzutów marketingowych (fala 45)', '', 'Dane w pełni syntetyczne (firma fikcyjna Medium Company, marka AI Company OS). Pliki PNG i wideo są tylko lokalnie (poza gitem).', ''];
for (const f of FILMS) {
  const dir = join(SCREENS, f.id);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((x) => x.endsWith('.png')).sort();
  } catch {
    /* brak zrzutów */
  }
  lines.push(`## ${f.id}: ${f.title}`, '', `Hak: ${CAPTIONS[f.id]?.hook ?? ''}`, '', `Zrzutów: ${files.length}`, '');
  for (const x of files) lines.push(`- \`${f.id}/${x}\` (${Math.round(statSync(join(dir, x)).size / 1024)} KB)`);
  lines.push('');
}
writeFileSync(join(SCREENS, 'INDEX.md'), lines.join('\n'));
process.stdout.write(`Zrzutów: ${total}, nagrań: ${videos}\n`);
