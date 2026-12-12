// Materialy marketingowe z instancji demo: zrzuty kluczowych ekranow (desktop 1920x1080 + mobile 390x844) i nagrania przeplywow (mp4).
// Uzycie: E2E_PASSWORD=... E2E_PORT=3150 node scripts/ui/marketing.mjs <outScreens> <outVideos>
// Wymaga serwera e2e z E2E_SEED_COMPANY=1. Wideo trafia poza git.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [shotsDir, videoDir] = [process.argv[2], process.argv[3]];
const base = `http://127.0.0.1:${process.env.E2E_PORT ?? 3150}`;
const PASS = process.env.E2E_PASSWORD;
mkdirSync(shotsDir, { recursive: true });
mkdirSync(videoDir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? '/usr/bin/chromium' });
const pause = (p, ms = 1200) => p.waitForTimeout(ms);

async function login(page, user = 'admin') {
  await page.goto(`${base}/login`);
  await page.getByLabel('Login').fill(user);
  await page.getByLabel('Hasło').fill(PASS);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(`${base}/`);
}
async function go(page, path, ms = 1500) {
  await page.goto(base + path, { waitUntil: 'networkidle' });
  await pause(page, ms);
}
const attempt = async (label, fn) => { try { await fn(); } catch (e) { console.log(`POMINIETO ${label}: ${String(e.message).split('\n')[0]}`); } };

// kroki wspolne: [nazwa, sciezka, akcja]
const SCREENS = [
  ['01-pulpit', '/'],
  ['02-biuro', '/biuro'],
  ['03-biuro-panel-agenta', '/biuro', async (p) => { await p.locator('.om-desk-btn').first().click(); await pause(p, 700); }],
  ['04-skrzynka-decyzji', '/inbox'],
  ['05-skrzynka-szkic-platnosci', '/inbox', async (p) => { await p.getByRole('button', { name: /płatności/ }).first().click(); await pause(p, 900); }],
  ['06-zatrudnij-agenta', '/ai-hr'],
  ['07-zatrudnij-persona', '/ai-hr', async (p) => { await p.locator('.hr-choice').first().click(); await p.getByRole('button', { name: 'Dalej' }).click(); await pause(p, 800); }],
  ['08-raport', '/raport'],
  ['09-zespol-ai', '/zespoly'],
  ['10-ksiazka-adresowa', '/ksiazka-adresowa'],
  ['11-finanse-ksiega', '/finanse/ksiega'],
  ['12-sprzedaz-crm', '/sprzedaz/crm'],
  ['13-dokumenty-dowod', '/dokumenty/dowod'],
  ['14-compliance', '/compliance'],
  ['15-ustawienia', '/ustawienia'],
  ['16-onboarding', '/onboarding'],
  ['17-kill-switch', '/', async (p) => { await p.getByRole('button', { name: /Zatrzymaj wszystkich agentów/ }).click(); await pause(p, 700); }],
];

for (const [tag, viewport, mobile] of [['', { width: 1920, height: 1080 }, false], ['-mobile', { width: 390, height: 844 }, true]]) {
  const ctx = await browser.newContext({ viewport, locale: 'pl-PL', deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  await login(page);
  for (const [name, path, action] of SCREENS) {
    await attempt(name + tag, async () => {
      await go(page, path);
      if (action) await action(page);
      await page.screenshot({ path: `${shotsDir}/${name}${tag}.png` });
    });
  }
  await ctx.close();
}

// nagrania przeplywow (1920x1080, ruch kursora jest widoczny dzieki powolnym akcjom)
async function record(name, user, flow) {
  const tmp = `${videoDir}/.tmp-${name}`;
  rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'pl-PL', recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } } });
  const page = await ctx.newPage();
  await login(page, user);
  await attempt(name, () => flow(page));
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm'));
  renameSync(`${tmp}/${webm}`, `${tmp}/in.webm`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${tmp}/in.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'fast', '-an', `${videoDir}/${name}.mp4`]);
  rmSync(tmp, { recursive: true, force: true });
  console.log(`nagranie ${name}.mp4`);
}

await record('flow-wlasciciel', 'admin', async (p) => {
  await pause(p, 2500);
  await go(p, '/inbox', 2000);
  await p.getByRole('button', { name: /płatności/ }).first().click();
  await pause(p, 2000);
  await p.getByRole('button', { name: 'Podgląd skutku' }).click();
  await pause(p, 1800);
  await p.getByRole('button', { name: 'Dane źródłowe' }).click();
  await pause(p, 4000);
  await p.getByRole('button', { name: /^Zatwierdź/ }).click();
  await pause(p, 2500);
  await go(p, '/raport', 3000);
  await go(p, '/', 2500);
});
await record('flow-kierownik', 'approver', async (p) => {
  await go(p, '/biuro', 3000);
  await p.locator('.om-desk-btn').first().click();
  await pause(p, 2500);
  await p.keyboard.press('Escape');
  await go(p, '/inbox', 2500);
  await p.getByRole('button', { name: /zamówienie|Zamówienie|Nowe zadanie/ }).first().click();
  await pause(p, 2500);
  await p.keyboard.press('Alt+a');
  await pause(p, 2500);
  await go(p, '/zespoly', 3000);
});
await record('flow-ai-hr', 'admin', async (p) => {
  await go(p, '/ai-hr', 2500);
  await p.locator('.hr-choice').first().click();
  await pause(p, 1500);
  for (let i = 0; i < 3; i++) {
    await p.getByRole('button', { name: /^Dalej$/ }).click();
    await pause(p, 2200);
  }
  await pause(p, 2500);
  await go(p, '/biuro', 3000);
});
await record('flow-admin', 'admin', async (p) => {
  await go(p, '/ustawienia', 3000);
  await go(p, '/compliance', 3000);
  await go(p, '/dokumenty/dowod', 3000);
  await go(p, '/', 1500);
  await p.getByRole('button', { name: /Zatrzymaj wszystkich agentów/ }).click();
  await pause(p, 3000);
  await p.keyboard.press('Escape');
  await pause(p, 1500);
});

await browser.close();
