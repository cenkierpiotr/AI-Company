// Biblioteka nagrań marketingowych (fala 45): Playwright recordVideo 1920x1080, slowMo 120 ms, widoczny kursor,
// zrzuty jasny/ciemny x desktop/mobile. Tylko na serwerze testowym z danymi syntetycznymi (E2E_SEED_COMPANY=1).
// Użycie: patrz run.ts. Hasło z E2E_PASSWORD, przeglądarka z E2E_CHROMIUM.
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CAPTIONS } from './captions.ts';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const RAW = join(ROOT, 'docs/marketing/raw');
export const SCREENS = join(ROOT, 'docs/marketing/screens');
export const BASE = `http://127.0.0.1:${process.env['E2E_PORT'] ?? 3101}`;
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';

export interface Ctx {
  page: Page;
  /** Tryb: 'video' (mutacje włączone) lub 'shots' (tylko odczyt). */
  mode: 'video' | 'shots';
}
export interface Step {
  /** Zmiana persony (login). */
  as?: string;
  go?: string;
  /** Akcja (klik, pisanie); mutating=true pomijana w przebiegach zrzutów. */
  act?: (c: Ctx) => Promise<void>;
  mutating?: boolean;
  /** Opis zrzutu (NN-opis). */
  shot?: string;
  /** Indeks napisu kroku z CAPTIONS (0..3). */
  caption?: number;
  /** Tekst, który musi być widoczny po wejściu na ekran, zanim pojawi się napis (unika napisu nad pustym ekranem). */
  ready?: string;
}
export interface Film {
  id: string;
  title: string;
  steps: Step[];
}

const VARIANTS = [
  { name: 'jasny-desktop', scheme: 'light', vp: { width: 1920, height: 1080 }, dsf: 2 },
  { name: 'ciemny-desktop', scheme: 'dark', vp: { width: 1920, height: 1080 }, dsf: 2 },
  { name: 'jasny-mobile', scheme: 'light', vp: { width: 390, height: 844 }, dsf: 2 },
  { name: 'ciemny-mobile', scheme: 'dark', vp: { width: 390, height: 844 }, dsf: 2 },
] as const;

const log = (m: string): void => void process.stdout.write(`${m}\n`);

export async function install(ctx: BrowserContext): Promise<void> {
  // Widoczny kursor i nakładka napisu; style tylko przez CSSOM (CSP bez unsafe-inline nie blokuje).
  await ctx.addInitScript(() => {
    // Motyw marketingowy: większe, czytelniejsze treści; ukryte techniczne wskaźniki paska stanu (zostaje wyłącznik awaryjny).
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        @media (min-width: 1000px) { main { zoom: 1.25; max-width: 82rem !important; } }
        .topbar, .systembar { font-size: 15px; }
        .systembar .sb-item:not(:first-child) { display: none; }
        .inbox-item { padding: 0.4rem 0.8rem; font-size: 1.02rem; }
        .zone ul { gap: 0.3rem !important; }
        .card { max-width: 62rem !important; margin: 1.2rem auto !important; }
        table { border-collapse: collapse; width: 100%; }
        th, td { padding: 0.45rem 0.8rem; border-bottom: 1px solid #c9d2de; text-align: left; }
      `);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch { /* brak wsparcia, trudno */ }
    const boot = (): void => {
      if (document.getElementById('mk-cursor') || !document.body) return;
      const c = document.createElement('div');
      c.id = 'mk-cursor';
      c.style.cssText = 'position:fixed;z-index:2147483647;width:22px;height:22px;border-radius:50%;background:rgba(255,80,0,.55);border:2px solid #fff;pointer-events:none;left:-40px;top:-40px;transform:translate(-50%,-50%)';
      const t = document.createElement('div');
      t.id = 'mk-caption';
      t.style.cssText = 'position:fixed;z-index:2147483647;left:50%;bottom:36px;transform:translateX(-50%);max-width:86vw;padding:14px 30px;border-radius:14px;background:rgba(15,23,42,.95);color:#fff;font:700 44px system-ui,sans-serif;text-align:center;pointer-events:none;display:none';
      const pend = (window as unknown as { __mkCap?: string }).__mkCap;
      if (pend) {
        t.textContent = pend;
        t.style.display = 'block';
      }
      document.body.append(c, t);
      addEventListener('mousemove', (e) => {
        c.style.left = `${e.clientX}px`;
        c.style.top = `${e.clientY}px`;
      }, true);
    };
    // Nagrania: nazwa produktu zostaje AI Company OS, ale bez kwot i walut (decyzja właściciela). Tylko harness nagrań, produkt bez zmian.
    const scrub = (): void => {
      if (!document.body) return;
      // Przejściowy błąd pobrania stanu systemu: nie pokazuj komunikatu o błędzie w nagraniu (miejsce zostaje).
      const sb = document.querySelector<HTMLElement>('.systembar');
      if (sb) sb.style.visibility = /niedostępny/.test(sb.textContent ?? '') ? 'hidden' : '';
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const v = n.nodeValue ?? '';
        if (/\d[\d\s.,]*\s?(zł|PLN|jednostki)/.test(v)) n.nodeValue = v.replace(/\d[\d\s.,]*\s?(zł|PLN|jednostki)/g, '\u2013');
      }
    };
    addEventListener('DOMContentLoaded', () => {
      scrub();
      new MutationObserver(scrub).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    });
    addEventListener('DOMContentLoaded', boot);
    setInterval(boot, 500);
  });
}

export async function caption(page: Page, text: string | undefined): Promise<void> {
  // Element napisu powstaje po załadowaniu strony: poczekaj na niego (inaczej napis ginie po nawigacji), a tekst zapamiętaj na wypadek odtworzenia elementu.
  await page.waitForFunction(() => Boolean(document.getElementById('mk-caption')), undefined, { timeout: 5000 }).catch(() => undefined);
  await page
    .evaluate((t) => {
      (window as unknown as { __mkCap?: string }).__mkCap = t ?? '';
      const el = document.getElementById('mk-caption');
      if (!el) return;
      el.textContent = t ?? '';
      el.style.display = t ? 'block' : 'none';
    }, text)
    .catch(() => undefined);
}

export async function login(page: Page, who: string): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Login').fill(who);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await page.waitForURL(`${BASE}/`, { timeout: 15_000 });
}

/** Klik z widocznym ruchem kursora; błąd nie przerywa nagrania. */
export async function click(page: Page, locator: ReturnType<Page['locator']>): Promise<boolean> {
  try {
    const el = locator.first();
    await el.waitFor({ state: 'visible', timeout: 4000 });
    await el.scrollIntoViewIfNeeded();
    const b = await el.boundingBox();
    if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 18 });
    await el.click({ timeout: 4000 });
    return true;
  } catch {
    log(`  (pominięto klik: ${String(locator)})`);
    return false;
  }
}

async function runSteps(film: Film, ctx: Ctx, onShot: (name: string) => Promise<void>, pause: number, mark?: (label: string) => void): Promise<void> {
  const caps = CAPTIONS[film.id];
  let first = true;
  let active: number | undefined;
  for (const s of film.steps) {
    try {
      if (s.as) {
        // Zmiana persony: napis znika (nie wisi nad logowaniem/pulpitem).
        if (ctx.mode === 'video' && active !== undefined) {
          await caption(ctx.page, undefined);
          mark?.(`x${active}`);
          active = undefined;
        }
        await login(ctx.page, s.as);
      }
      if (s.go) {
        // Przy zmianie ekranu stary napis znika od razu (znacznik x<i>), żeby nie wisiał nad innym ekranem.
        if (ctx.mode === 'video' && active !== undefined) {
          await caption(ctx.page, undefined);
          mark?.(`x${active}`);
          active = undefined;
        }
        // 'domcontentloaded': przy obciążonej maszynie zdarzenie 'load' spóźnia się o kilka sekund względem widocznego ekranu.
        await ctx.page.goto(`${BASE}${s.go}`, { waitUntil: 'domcontentloaded' });
        // Nie nagrywaj pustych ekranów: czekaj aż zniknie komunikat ładowania.
        await ctx.page
          .waitForFunction(() => !/Wczytywanie|Przygotowywanie/.test(document.body.innerText) && (location.pathname === '/login' || /Kill-switch/.test(document.body.innerText)), undefined, { timeout: 15_000 })
          .catch(() => undefined);
      }
      if (s.ready) await ctx.page.getByText(s.ready).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
      if (first && ctx.mode === 'video') await caption(ctx.page, caps?.hook);
      if (first) mark?.('start');
      first = false;
      if (s.caption !== undefined && ctx.mode === 'video') {
        await caption(ctx.page, caps?.steps[s.caption]);
        mark?.(`c${s.caption}`);
        active = s.caption;
      }
      if (s.act && !(s.mutating && ctx.mode === 'shots')) await s.act(ctx);
      await ctx.page.waitForTimeout(pause);
      if (s.shot) await onShot(s.shot);
    } catch (e) {
      log(`  (krok pominięty: ${(e as Error).message.split('\n')[0]})`);
    }
  }
}

export async function recordFilm(browser: Browser, film: Film): Promise<{ shots: number; video: boolean }> {
  const dir = join(SCREENS, film.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(RAW, { recursive: true });
  let shots = 0;
  // 1) Przebiegi zrzutów (bez wideo, bez mutacji): 3 warianty; jasny desktop robi przebieg wideo.
  for (const v of VARIANTS.filter((x) => x.name !== 'jasny-desktop' && !process.env['MK_NOSHOTS'])) {
    const ctx = await browser.newContext({ viewport: v.vp, deviceScaleFactor: v.dsf, colorScheme: v.scheme, locale: 'pl-PL' });
    await install(ctx);
    const page = await ctx.newPage();
    let n = 0;
    await runSteps(film, { page, mode: 'shots' }, async (name) => {
      n += 1;
      await page.screenshot({ path: join(dir, `${String(n).padStart(2, '0')}-${name}-${v.name}.png`) });
      shots += 1;
    }, 400);
    await ctx.close();
  }
  // 2) Przebieg wideo 1920x1080 (jasny desktop, mutacje włączone), zrzuty 2x w trakcie.
  const tmp = join(RAW, `.tmp-${film.id}`);
  rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: 'pl-PL',
    recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } },
  });
  await install(ctx);
  const page = await ctx.newPage();
  const t0 = Date.now();
  const marks: Record<string, number> = {};
  let n = 0;
  await runSteps(film, { page, mode: 'video' }, async (name) => {
    n += 1;
    await page.screenshot({ path: join(dir, `${String(n).padStart(2, '0')}-${name}-jasny-desktop.png`) });
    shots += 1;
  }, 1600, (l) => {
    if (!(l in marks)) marks[l] = (Date.now() - t0) / 1000;
  });
  await caption(page, undefined);
  // Rzeczywiste czasy segmentów napisów (sekundy od początku nagrania); montaż dopasowuje napisy do ekranów.
  writeFileSync(join(RAW, `${film.id}.timing.json`), JSON.stringify(marks));
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm'));
  if (webm) renameSync(join(tmp, webm), join(RAW, `${film.id}.webm`));
  rmSync(tmp, { recursive: true, force: true });
  return { shots, video: Boolean(webm) };
}

export async function launch(): Promise<Browser> {
  return chromium.launch({
    slowMo: 120,
    ...(process.env['E2E_CHROMIUM'] ? { executablePath: process.env['E2E_CHROMIUM'] } : {}),
  });
}

/** Nagranie pionowe 9:16 (rolki): viewport 720x1280 skalowany do 1080x1920, tylko przebieg wideo. */
export async function recordPortrait(browser: Browser, film: Film): Promise<boolean> {
  mkdirSync(RAW, { recursive: true });
  const tmp = join(RAW, `.tmp-p-${film.id}`);
  rmSync(tmp, { recursive: true, force: true });
  const ctx = await browser.newContext({
    viewport: { width: 720, height: 1280 },
    deviceScaleFactor: 1,
    colorScheme: 'light',
    locale: 'pl-PL',
    recordVideo: { dir: tmp, size: { width: 1080, height: 1920 } },
  });
  await install(ctx);
  // Rolka: napis dodaje montaż (ffmpeg); napis ze strony byłby przycięty, więc go ukrywamy.
  await ctx.addInitScript(() => {
    try {
      const sh = new CSSStyleSheet();
      sh.replaceSync('#mk-caption{display:none !important}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sh];
    } catch { /* brak wsparcia */ }
  });
  const page = await ctx.newPage();
  const t0 = Date.now();
  const marks: Record<string, number> = {};
  await runSteps(film, { page, mode: 'video' }, async () => undefined, 1600, (l) => {
    if (!(l in marks)) marks[l] = (Date.now() - t0) / 1000;
  });
  await caption(page, undefined);
  writeFileSync(join(RAW, `portrait-${film.id}.timing.json`), JSON.stringify(marks));
  await ctx.close();
  const webm = readdirSync(tmp).find((f) => f.endsWith('.webm'));
  if (webm) renameSync(join(tmp, webm), join(RAW, `portrait-${film.id}.webm`));
  rmSync(tmp, { recursive: true, force: true });
  return Boolean(webm);
}
