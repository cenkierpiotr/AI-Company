// Nagrania ekranu produktu dla filmu ACOS (etap 1): 40 krotkich klipow, po jednym na scene.
// Uzycie: E2E_PASSWORD=... E2E_PORT=3150 node scripts/ui/film-etap1-ekran.mjs <outDir> [id,id,...]
// Lokalna instancja demo (E2E_SEED_COMPANY=1), NIE prod. Kwoty i IBAN maskowane w DOM (MutationObserver). Portrety w produkcie sa syntetyczne z chipem AI.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const only = process.argv[3] ? process.argv[3].split(',') : null;
const base = `http://127.0.0.1:${process.env.E2E_PORT ?? 3150}`;
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM ?? '/usr/bin/chromium' });
const MASK = `(() => { const re1=/PL\\d{10,}/g, re2=/(?<![\\d.])\\d{1,3}(?:\\s?\\d{3})*[.,]\\d{2}(?![\\d.])(\\s?(PLN|zł|EUR|USD))?/gi; const run=()=>{ const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT); let n; while((n=w.nextNode())){ const v=n.nodeValue; const r=v.replace(re1,'PL** **** ****').replace(re2,'***'); if(r!==v) n.nodeValue=r; } }; run(); new MutationObserver(run).observe(document.body,{subtree:true,childList:true,characterData:true}); })()`;
const T = 1000;
// kroki: [rodzaj, arg]: wait ms | scroll px (plynnie ~1.5 s) | click tekst | hover tekst | goto sciezka
const SPEC = {
  s02: ['/inbox', ['wait', 2500], ['scroll', 500], ['wait', 3500], ['scroll', 400], ['wait', 3500]],
  s06: ['/ustawienia', ['wait', 2500], ['click', 'AKCEPTACJE'], ['wait', 4000], ['scroll', 300], ['wait', 4000]],
  s47: ['/ustawienia', ['wait', 2500], ['scroll', 900], ['wait', 4500], ['scroll', 300], ['wait', 3000]],
  s49: ['/compliance', ['wait', 3000], ['scroll', 500], ['wait', 4000], ['scroll', 300], ['wait', 3500]],
  s51: ['/inbox', ['wait', 2500], ['click', 'Odpowiedź na e-mail'], ['wait', 4500], ['scroll', 400], ['wait', 4000]],
  s04: ['/inbox', ['wait', 2500], ['hover', 'Zapłać'], ['wait', 3000], ['scroll', 250], ['wait', 3000]],
  s08: ['/onboarding', ['wait', 2500], ['scroll', 300], ['wait', 3000], ['scroll', 300], ['wait', 3000]],
  s10: ['/', ['wait', 3000], ['scroll', 400], ['wait', 3000], ['scroll', 400], ['wait', 3000]],
  s14: ['/', ['wait', 1500], ['zoom', 1.5], ['wait', 1500], ['hover', 'Przejdź do skrzynki'], ['wait', 4500], ['scroll', 120], ['wait', 3000]],
  s15: ['/', ['wait', 1500], ['zoom', 1.35], ['focus', 'Czeka na Twoją zgodę'], ['wait', 4500], ['scroll', 150], ['wait', 4500]],
  s16: ['/', ['wait', 1500], ['zoom', 1.6], ['focus', 'Podłącz źródło'], ['wait', 3000], ['hover', 'Podłącz księgowość'], ['wait', 4500], ['wait', 2500]],
  s17: ['/', ['wait', 1500], ['zoom', 1.3], ['focus', 'Mózg firmy'], ['wait', 4500], ['scroll', 200], ['wait', 4500]],
  s18: ['/', ['wait', 1500], ['zoom', 1.4], ['focus', 'Wymaga uwagi'], ['wait', 3500], ['hover', 'Sprawdź'], ['wait', 3500], ['scroll', 250], ['wait', 2500]],
  s21: ['/biuro', ['wait', 1500], ['zoom', 1.4], ['focus', 'Finanse'], ['wait', 3500], ['hover', 'Szymon'], ['wait', 3500], ['scroll', 150], ['wait', 3000]],
  s24: ['/ai-hr', ['wait', 2500], ['sel', '.hr-choice'], ['wait', 2000], ['click', 'Dalej'], ['wait', 2500], ['click', 'Dalej'], ['wait', 2500], ['click', 'Dalej'], ['wait', 3000]],
  s25: ['/inbox', ['wait', 3500], ['scroll', 300], ['wait', 3500], ['scroll', -300], ['wait', 3500]],
  s26: ['/ustawienia#set-approvals', ['wait', 3000], ['scroll', 500], ['wait', 3500], ['hover', 'Sprawdź'], ['wait', 3500]],
  s27: ['/ustawienia#set-approvals', ['wait', 2000], ['scroll', 900], ['wait', 3500], ['scroll', 300], ['wait', 4000]],
  s28: ['/inbox', ['wait', 3000], ['hover', 'Nowe zadanie'], ['wait', 3500], ['scroll', 300], ['wait', 3500]],
  s29: ['/inbox', ['wait', 2500], ['click', 'Odpowiedź na e-mail'], ['wait', 4000], ['scroll', 250], ['wait', 4000]],
  s30: ['/inbox', ['wait', 2500], ['click', 'Podgląd skutku'], ['wait', 4500], ['scroll', 250], ['wait', 4000]],
  s31: ['/inbox', ['wait', 2500], ['hover', 'Zatwierdź'], ['wait', 4500], ['scroll', 250], ['wait', 4000]],
  s32: ['/inbox', ['wait', 3000], ['hover', 'Odrzuć'], ['wait', 3500], ['scroll', 300], ['wait', 3500]],
  s34: ['/ai-hr', ['wait', 2500], ['scroll', 300], ['wait', 3000], ['scroll', 300], ['wait', 3000], ['scroll', -300], ['wait', 2500]],
  s35: ['/ai-hr', ['wait', 2000], ['scroll', 500], ['wait', 4500], ['scroll', 350], ['wait', 4000]],
  s37: ['/ai-hr', ['wait', 2500], ['sel', '.hr-choice'], ['wait', 1500], ['click', 'Dalej'], ['wait', 2500], ['click', 'Dalej'], ['wait', 3000], ['scroll', 250], ['wait', 3500]],
  s38: ['/raport', ['wait', 3500], ['scroll', 250], ['wait', 4000], ['scroll', 250], ['wait', 3500]],
  s39: ['/raport', ['wait', 2500], ['scroll', 450], ['wait', 4500], ['scroll', 250], ['wait', 3500]],
  s40: ['/', ['wait', 2500], ['click', 'WSZYSTKIE MODUŁY'], ['wait', 4500], ['scroll', 300], ['wait', 4500]],
  s42: ['/', ['wait', 2000], ['zoom', 1.25], ['hover', 'Stop'], ['wait', 4500], ['focus', 'Poziom firmy'], ['wait', 4500]],
  s45: ['/ustawienia', ['wait', 3500], ['hover', 'Dziennik aktywny'], ['wait', 4500], ['scroll', 250], ['wait', 3500]],
  s53: ['/compliance', ['wait', 3000], ['scroll', 300], ['wait', 3000], ['click', 'Rejestr czynności'], ['wait', 3500], ['click', 'Dostawcy'], ['wait', 3000]],
  s57: ['/', ['wait', 2500], ['hover', 'Stop'], ['wait', 4000], ['goto', '/ustawienia'], ['wait', 3500]],
  s59: ['/onboarding', ['wait', 2500], ['hover', 'Otwórz ustawienia'], ['wait', 4000], ['scroll', 300], ['wait', 3500]],
  s60: ['/', ['wait', 2500], ['scroll', 1200], ['wait', 4500], ['scroll', -1200], ['wait', 2500]],
  s61: ['/', ['wait', 2000], ['zoom', 1.5], ['focus', 'Poziom firmy'], ['wait', 4500], ['scroll', 200], ['wait', 4500]],
  s12: ['/biuro', ['wait', 3000], ['scroll', 300], ['wait', 4500], ['scroll', 250], ['wait', 3500]],
  s19: ['/', ['wait', 1500], ['zoom', 1.8], ['wait', 1000], ['hover', 'Stop'], ['wait', 5500], ['wait', 3500]],
  s20: ['/biuro', ['wait', 1500], ['zoom', 1.5], ['focus', 'Sprzedaż'], ['wait', 4500], ['scroll', 150], ['wait', 4500]],
  s22: ['/biuro', ['wait', 1500], ['zoom', 2], ['focus', 'Zatrudnij pierwszego agenta'], ['wait', 3000], ['hover', 'Zatrudnij pierwszego agenta'], ['wait', 5500], ['wait', 3000]],
  s36: ['/ai-hr', ['wait', 2500], ['scroll', 250], ['wait', 4500], ['hover', 'Asystent'], ['wait', 5000]],
  s41: ['/dokumenty/dowod', ['wait', 3500], ['scroll', 150], ['wait', 4500], ['wait', 3500]],
  s43: ['/', ['wait', 2500], ['click', 'Stop'], ['wait', 5000], ['wait', 4500]],
  s54: ['/ustawienia', ['wait', 2000], ['click', 'INTEGRACJE'], ['wait', 4500], ['scroll', 300], ['wait', 4500]],
  s55: ['/ustawienia', ['wait', 2000], ['click', 'OZNACZENIE AI'], ['wait', 4500], ['scroll', 400], ['wait', 4500]],
};
const pw = process.env.E2E_PASSWORD;
// jedno logowanie, stan sesji do nagran (zeby w klipach nie bylo ekranu logowania)
const lc = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'pl-PL' }); const lp = await lc.newPage();
await lp.goto(`${base}/login`); await lp.getByLabel('Login').fill('admin'); await lp.getByLabel('Hasło').fill(pw);
await lp.getByRole('button', { name: 'Zaloguj się' }).click(); await lp.waitForURL(`${base}/`);
const state = await lc.storageState(); await lc.close();
for (const [id, [route, ...steps]] of Object.entries(SPEC)) {
  if (only && !only.includes(id)) continue;
  const tmp = `${out}/.tmp-${id}`; rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: 'pl-PL', storageState: state, recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } } });
  await ctx.addInitScript(`window.addEventListener('DOMContentLoaded', () => { ${MASK} });`);
  const page = await ctx.newPage();
  await page.goto(base + route, { waitUntil: 'networkidle' }); await page.evaluate(MASK);
  for (const [k, a] of steps) {
    try {
      if (k === 'wait') await page.waitForTimeout(a);
      else if (k === 'scroll') { await page.mouse.move(960, 600); for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, a / 15); await page.waitForTimeout(100); } }
      else if (k === 'click') await page.getByText(a, { exact: false }).first().click({ timeout: 4000 });
      else if (k === 'sel') await page.locator(a).first().click({ timeout: 4000 });
      else if (k === 'zoom') await page.evaluate((z) => { document.documentElement.style.zoom = z; }, a);
      else if (k === 'focus') await page.getByText(a, { exact: false }).first().evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      else if (k === 'hover') await page.getByText(a, { exact: false }).first().hover({ timeout: 4000 });
      else if (k === 'goto') { await page.goto(base + a, { waitUntil: 'networkidle' }); await page.evaluate(MASK); }
    } catch (e) { console.log(id, 'krok', k, a, 'pominiety:', e.message.split('\n')[0]); await page.waitForTimeout(1500); }
  }
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm')); renameSync(`${tmp}/${webm}`, `${tmp}/in.webm`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.8', '-i', `${tmp}/in.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'fast', '-r', '30', '-an', `${out}/acos-${id}.mp4`]);
  rmSync(tmp, { recursive: true, force: true }); console.log('nagranie', id);
}
await browser.close();
