// Nagrywanie scenariuszy Studio: node apps/studio/record.mjs <outDir> [scenariusz...]. Wymaga działającego Vite na STUDIO_URL.
import { chromium } from 'playwright';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const out = process.argv[2];
const ids = process.argv.slice(3).length ? process.argv.slice(3) : ['ksef', 'oferta'];
const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:5199';
const DUR = { ksef: 44000, oferta: 42000, telefon: 38000, rodo: 42000, awaria: 40000, zakupy: 42000, windykacja: 38000, hr: 38000, wsparcie: 38000, audyt: 36000, marketing: 36000 };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const id of ids) {
  const tmp = join(out, `tmp-${id}`);
  rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } } });
  const page = await ctx.newPage();
  await page.goto(`${base}/?scenario=${id}&autoplay=1&speed=1`);
  await page.waitForTimeout(DUR[id] ?? 45000);
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm'));
  renameSync(join(tmp, webm), join(out, `studio-${id}.webm`));
  execFileSync('nice', ['-n', '15', 'ffmpeg', '-y', '-loglevel', 'error', '-threads', '2', '-i', join(out, `studio-${id}.webm`), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', join(out, `studio-${id}.mp4`)]);
  rmSync(tmp, { recursive: true, force: true });
  console.log('OK', id);
}
await browser.close();
