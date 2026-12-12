// Nagrania etapu 1 filmu: scena 26-27 (macierz polityk, twarde podlogi) i flow AI HR po poprawce /zespoly.
// Uzycie: E2E_PASSWORD=... E2E_PORT=3150 node scripts/ui/film-etap1.mjs <outDir>  (lokalna instancja demo, NIE prod)
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const base = `http://127.0.0.1:${process.env.E2E_PORT ?? 3150}`;
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? '/usr/bin/chromium' });
const pause = (p, ms = 1200) => p.waitForTimeout(ms);
// maskowanie kwot i IBAN: zastepuje liczby z waluta/IBAN tekstem "***" w DOM przed zrzutem
const MASK = `(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { n.nodeValue = n.nodeValue.replace(/PL\\d{10,}/g, 'PL** **** ****').replace(/\\d[\\d\\s.,]*\\s?(PLN|zł|EUR|USD)/gi, '*** '); } })()`;
async function ctxFor(name, record) {
  const tmp = `${out}/.tmp-${name}`; rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'pl-PL', ...(record ? { recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } } } : {}) });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.getByLabel('Login').fill('admin'); await page.getByLabel('Hasło').fill(process.env.E2E_PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click(); await page.waitForURL(`${base}/`);
  return { ctx, page, tmp };
}
async function finish(name, ctx, tmp) {
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm')); renameSync(`${tmp}/${webm}`, `${tmp}/in.webm`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${tmp}/in.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'fast', '-an', `${out}/${name}.mp4`]);
  rmSync(tmp, { recursive: true, force: true }); console.log('nagranie', name);
}
// 26-27: macierz polityk
{
  const { ctx, page, tmp } = await ctxFor('flow-polityki', true);
  await page.goto(`${base}/ustawienia#set-approvals`, { waitUntil: 'networkidle' });
  await page.locator('#set-approvals').scrollIntoViewIfNeeded(); await pause(page, 3000);
  await page.screenshot({ path: `${out}/26-macierz-polityk.png` });
  await page.locator('.ap-presets').scrollIntoViewIfNeeded(); await pause(page, 2500);
  await page.locator('.ap-matrix').evaluate((e) => e.scrollIntoView({ block: 'start' })); await pause(page, 2500);
  await page.locator('tr[data-category="payment"] button', { hasText: 'Sprawdź' }).click(); await pause(page, 2500); await page.screenshot({ path: `${out}/26b-sprawdz-platnosci.png` });
  await page.locator('tr[data-category="payment"] button', { hasText: 'Odblokuj' }).click(); await pause(page, 3500);
  await page.screenshot({ path: `${out}/27a-odblokuj-platnosci.png` });
  await page.getByRole('button', { name: 'Anuluj' }).click(); await pause(page, 1000);
  await page.locator('tr[data-category="data_deletion"]').evaluate((e) => e.scrollIntoView({ block: 'center' })); await pause(page, 3500);
  await page.screenshot({ path: `${out}/27b-usuwanie-danych-podloga.png` });
  await page.locator('tr[data-category="data_deletion"] button', { hasText: 'Sprawdź' }).click(); await pause(page, 3000);
  await finish('flow-polityki', ctx, tmp);
}
// AI HR + /zespoly
{
  const { ctx, page, tmp } = await ctxFor('flow-ai-hr', true);
  await page.goto(`${base}/ai-hr`, { waitUntil: 'networkidle' }); await page.evaluate(MASK); await pause(page, 2500);
  await page.screenshot({ path: `${out}/35-ai-hr.png` });
  await page.locator('.hr-choice').first().click(); await pause(page, 1500);
  for (let i = 0; i < 3; i++) { await page.getByRole('button', { name: /^Dalej$/ }).click(); await pause(page, 2200); }
  await page.screenshot({ path: `${out}/37-ai-hr-kreator.png` }); await pause(page, 2000);
  await page.goto(`${base}/zespoly`, { waitUntil: 'networkidle' }); await page.evaluate(MASK); await pause(page, 3500);
  await page.screenshot({ path: `${out}/38-zespoly.png` });
  await page.goto(`${base}/biuro`, { waitUntil: 'networkidle' }); await pause(page, 3000);
  await finish('flow-ai-hr', ctx, tmp);
}
await browser.close();
