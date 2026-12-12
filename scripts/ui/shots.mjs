// Zrzuty UI v2: node scripts/ui/shots.mjs <outDir> [desktop|mobile|all] [tras1,tras2|all]
// Wymaga serwera e2e z E2E_SEED_COMPANY=1 (E2E_PORT, domyślnie 3150) i E2E_PASSWORD. Chromium z E2E_CHROMIUM lub /usr/bin/chromium.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const out = process.argv[2] ?? 'docs/ui/v2-screens';
const mode = process.argv[3] ?? 'all';
const only = process.argv[4] && process.argv[4] !== 'all' ? process.argv[4].split(',') : null;
const base = `http://127.0.0.1:${process.env.E2E_PORT ?? 3150}`;
const ROUTES = (process.env.SHOT_ROUTES ?? '/,/biuro,/raport,/inbox,/ai-hr,/ustawienia,/onboarding').split(',');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? '/usr/bin/chromium' });
const errors = [];
const sizes = [];
if (mode !== 'mobile') sizes.push(['d', { width: 1920, height: 1080 }, false]);
if (mode !== 'desktop') sizes.push(['m', { width: 390, height: 844 }, true]);
for (const [tag, viewport, mobile] of sizes) {
  const ctx = await browser.newContext({ viewport, locale: 'pl-PL', deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`${tag} ${page.url()} ${m.type()}: ${m.text().slice(0, 200)}`); });
  page.on('pageerror', (e) => errors.push(`${tag} ${page.url()} pageerror: ${e.message.slice(0, 200)}`));
  await page.goto(`${base}/login`);
  await page.getByLabel('Login').fill('admin');
  await page.getByLabel('Hasło').fill(process.env.E2E_PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(`${base}/`);
  for (const r of ROUTES) {
    if (only && !only.includes(r)) continue;
    await page.goto(base + r, { waitUntil: 'networkidle' });
    await page.waitForTimeout(900);
    const name = (r === '/' ? 'pulpit' : r.slice(1).replace(/\//g, '-')) + (mobile ? '-mobile' : '');
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join('\n') : 'brak bledow konsoli');
