// Galeria zrzutów marketingowych: każda perspektywa i przepływ UI, 1920x1080, jasny i ciemny motyw.
// Dane wyłącznie syntetyczne (Medium Company, AI Company OS). Uruchomienie jak run.ts (patrz tam), potem:
//   node --experimental-strip-types tests/e2e/marketing/gallery.ts [--dir=<katalog wyjściowy>] [id ...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, click, install, launch, login, ROOT } from './lib.ts';
import type { Page } from '@playwright/test';

if (!process.env['E2E_PASSWORD']) throw new Error('Ustaw E2E_PASSWORD');
const outArg = process.argv.find((x) => x.startsWith('--dir='));
const OUT = outArg ? outArg.slice(6) : join(ROOT, 'docs/marketing/screens');
const only = process.argv.slice(2).filter((x) => !x.startsWith('--'));

interface Shot {
  /** Nazwa pliku bez motywu, np. 01-pulpit. */
  id: string;
  as?: string;
  go?: string;
  /** Opis do INDEX.md (PL, 1-2 zdania). */
  desc: string;
  flow: string;
  ready?: string;
  act?: (p: Page) => Promise<void>;
  /** Pomiń motyw jasny (rzadko). */
  themes?: ('jasny' | 'ciemny')[];
}

const hold = (ms: number) => async (p: Page): Promise<void> => void (await p.waitForTimeout(ms));
const pickItem = (kind: RegExp, text: string, open = true) => async (p: Page): Promise<void> => {
  const items = p.getByRole('button', { name: kind });
  await items.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  const n = await items.count();
  for (let i = 0; i < n; i += 1) {
    await click(p, items.nth(i));
    await p.waitForTimeout(500);
    const body = await p.getByTestId('draft-body').first().innerText().catch(() => '');
    if (body.includes(text)) break;
  }
  if (open) for (const s of ['Podgląd skutku', 'Dane źródłowe']) await click(p, p.getByRole('button', { name: s }));
  await p.waitForTimeout(500);
};
const query = (fields: Record<string, string>) => async (p: Page): Promise<void> => {
  for (const [label, v] of Object.entries(fields)) await p.getByLabel(label).first().fill(v).catch(() => undefined);
  await click(p, p.getByRole('button', { name: 'Pokaż' }));
  await p.waitForTimeout(1500);
};
const scrollToText = (t: string | RegExp) => async (p: Page): Promise<void> => {
  await p.getByText(t).first().scrollIntoViewIfNeeded().catch(() => undefined);
  await p.waitForTimeout(600);
};

export const SHOTS: Shot[] = [
  { id: '01-logowanie', go: '/login', flow: 'Dostęp i role', desc: 'Ekran logowania AI Company OS. Dostęp tylko dla zalogowanych kont z przypisaną rolą.' },
  { id: '02-pulpit-kpi-ai-ceo', as: 'prezeska', go: '/', ready: 'Pulpit', flow: 'Pulpit i AI CEO', desc: 'Pulpit prezeski: kafle KPI, pozycje czekające na zgodę, agenci AI i rekomendacja AI CEO ze źródłami i założeniami.' },
  { id: '03-pulpit-poranny-raport', as: 'prezeska', go: '/', ready: 'Pulpit', act: scrollToText(/[Pp]oranny/), flow: 'Poranny raport', desc: 'Poranny raport: podsumowanie nocnej pracy agentów i liczba szkiców czekających na decyzję człowieka.' },
  { id: '04-skrzynka-decyzji', as: 'ksiegowa', go: '/inbox', flow: 'Waiting on Your Yes', desc: 'Skrzynka decyzji: kolejka pozycji czekających na zgodę, pogrupowana według pilności (krytyczne, wymaga uwagi, rutynowe).' },
  { id: '05-zatwierdzanie-platnosci-ksef', as: 'ksiegowa', go: '/inbox', act: pickItem(/Płatność/, 'Hurtownia Zielona Dolina'), flow: 'Zatwierdzanie i KSeF', desc: 'Szkic płatności z faktury KSeF z podglądem skutku i danymi źródłowymi obok. Zatwierdzenie jest jednym świadomym kliknięciem człowieka.' },
  { id: '06-ksiegowosc-draft-zapisu', as: 'ksiegowa', go: '/inbox', act: pickItem(/Zadanie/, 'Draft zapisu księgowego'), flow: 'Księgowość: drafty', desc: 'Księgowość działa na draftach: agent przygotowuje zapis księgowy, księgowa go zatwierdza albo poprawia.' },
  { id: '07-windykacja-szkic-w-skrzynce', as: 'ksiegowa', go: '/inbox', act: pickItem(/Odpowiedź e-mail/, 'Przypomnienie o płatności'), flow: 'Windykacja', desc: 'Monit windykacyjny jako szkic e-mail w skrzynce decyzji: nic nie wychodzi do dłużnika bez zgody człowieka.' },
  { id: '08-windykacja-naleznosci', as: 'ksiegowa', go: '/sprzedaz/windykacja', act: query({ 'Na dzień': '2026-12-09' }), flow: 'Windykacja', desc: 'Lista należności przeterminowanych z etapem windykacji i statusem szkicu monitu.' },
  { id: '09-ai-hr-persony-i-szkice-rol', as: 'hr', go: '/ai-hr', ready: 'Persony', flow: 'AI HR', desc: 'AI HR: katalog person pracowników AI z plakietką AI oraz szkice ról z wywiadów, czekające na zatrudnienie.' },
  { id: '10-ai-hr-zatrudnienie-do-zgody', as: 'prezeska', go: '/inbox', act: async (p) => { await pickItem(/Zadanie/, 'Zatrudnienie agenta AI')(p); await scrollToText('Co się stanie')(p); }, flow: 'AI HR', desc: 'Zatrudnienie agenta AI jako pozycja w skrzynce decyzji: rola, persona i akredytacje wymagają zatwierdzenia przez człowieka.' },
  { id: '11-dzial-cmo-marketing', as: 'handlowiec', go: '/sprzedaz/marketing', act: query({ 'Identyfikator kampanii': 'newsletter-grudniowy' }), flow: 'Działy: CMO', desc: 'Dział marketingu (CMO): metryki kampanii. Wysyłka kampanii wymaga zgodności i zatwierdzenia człowieka.' },
  { id: '12-dzial-cro-sprzedaz-crm', as: 'handlowiec', go: '/sprzedaz/crm', act: query({ 'Cel zgody (marketing lub sales)': 'sales' }), flow: 'Działy: CRO', desc: 'Dział sprzedaży (CRO): kontakty CRM ze zgodą na wskazany cel, zgodnie z RODO.' },
  { id: '13-dzial-coo-obsluga-klienta', as: 'konsultantka', go: '/support', ready: 'Zgłoszenia', flow: 'Działy: COO', desc: 'Dział operacji (COO): zgłoszenia klientów z priorytetem i terminem SLA.' },
  { id: '14-dzial-coo-projekty', as: 'prezeska', go: '/projects', ready: 'Katalog projektów', flow: 'Działy: COO', desc: 'Operacje: katalog projektów z fazą i bramką decyzyjną.' },
  { id: '15-dzial-cfo-ksiega-glowna', as: 'ksiegowa', go: '/finanse/ksiega', act: query({ 'Okres (RRRR-MM)': '2026-12' }), flow: 'Działy: CFO', desc: 'Dział finansów (CFO): bilans próbny księgi głównej. Zapisy powstają jako drafty.' },
  { id: '16-dzial-cfo-budzet', as: 'prezeska', go: '/finanse/budzet', act: query({ 'Rok obrotowy': '2026' }), flow: 'Działy: CFO', desc: 'Raport controllingowy: budżety per centrum kosztów i ich wykorzystanie.' },
  { id: '17-ksef-erp-przebiegi', as: 'ksiegowa', go: '/finanse/p2p', ready: 'Przebiegi', act: hold(1500), flow: 'KSeF i ERP', desc: 'KSeF i ERP: przebiegi importu z ERP, kwarantanna rekordów z błędami i przebiegi eksportu do KSeF.' },
  { id: '18-zakupy-ranking-dostawcow', as: 'kupiec', go: '/finanse/zakupy', ready: 'Ranking', act: hold(1500), flow: 'Działy: CFO', desc: 'Zaopatrzenie: ranking dostawców z ocen terminowości i jakości.' },
  { id: '19-kill-switch-pytanie', as: 'prezeska', go: '/admin/ekonomia', ready: 'Ekonomia', act: async (p) => void (await click(p, p.getByRole('button', { name: 'Włącz kill-switch' }))), flow: 'Kill-switch', desc: 'Wyłącznik awaryjny: okno potwierdzenia z obowiązkowym powodem zatrzymuje wszystkich agentów.' },
  {
    id: '20-kill-switch-wlaczony',
    as: 'prezeska',
    go: '/admin/ekonomia',
    ready: 'Ekonomia',
    flow: 'Kill-switch',
    desc: 'Stan po włączeniu kill-switcha: pasek systemowy pokazuje WŁĄCZONY, agenci nie wykonują żadnych działań. Po zrzucie stan jest przywracany.',
    act: async (p) => {
      if (await click(p, p.getByRole('button', { name: 'Włącz kill-switch' }))) {
        await p.getByLabel('Powód').fill('ćwiczenie awaryjne');
        await click(p, p.getByRole('button', { name: 'Potwierdzam' }));
        await p.waitForTimeout(1500);
      }
    },
  },
  { id: '21-ustawienia-przelaczniki-off', as: 'administrator', go: '/ustawienia', ready: 'Ustawienia', act: hold(800), flow: 'Ustawienia i integracje', desc: 'Strona Ustawienia: przełączniki opcjonalnych integracji (auto-akredytacja, alerty e-mail, kopie off-site), wszystkie domyślnie wyłączone, zmiany trafiają do audytu.' },
  { id: '22-audyt-dokumenty-i-dowody', as: 'audytor', go: '/dokumenty', ready: 'Dokumenty', act: hold(800), flow: 'Audyt', desc: 'Audytor (rola tylko do odczytu): rejestr dokumentów i dowodów.' },
  { id: '23-audyt-raport-i-lancuch-wersji', as: 'audytor', go: '/dokumenty/d6', act: hold(1500), flow: 'Audyt', desc: 'Raport audytowy z łańcuchem wersji, sumami kontrolnymi i krokami zatwierdzenia.' },
  { id: '24-audyt-slad-pracy-agenta', as: 'audytor', go: '/tasks/44444444-4444-4444-8444-444444444444/stepper', ready: 'Czeka na zatwierdzenie', flow: 'Audyt', desc: 'Ślad pracy agenta krok po kroku: od pobrania faktury z KSeF po oczekiwanie na zatwierdzenie.' },
  { id: '25-zgodnosc-rejestr-ai-i-rodo', as: 'inspektor', go: '/admin/compliance', act: hold(1500), flow: 'Zgodność i audyt', desc: 'Zgodność: rejestr systemów AI z klasami ryzyka, rejestr czynności przetwarzania i dostawcy z umowami powierzenia.' },
  { id: '26-zgodnosc-zgloszenia', as: 'inspektor', go: '/compliance/whistle', act: hold(1500), flow: 'Zgodność i audyt', desc: 'Kanał zgłoszeń nieprawidłowości z terminami potwierdzenia.' },
  { id: '27-metryki-decyzji', as: 'prezeska', go: '/admin/metryki', act: hold(2500), flow: 'Metryki i ekonomia', desc: 'Metryki decyzji: czas na decyzję, odsetek zatwierdzeń bez edycji i tempo pracy zespołu.' },
  { id: '28-ekonomia-ai', as: 'prezeska', go: '/admin/ekonomia', ready: 'Ekonomia', act: hold(1500), flow: 'Metryki i ekonomia', desc: 'Ekonomia AI: liczba faktur, czas na decyzję i oszczędność czasu względem pracy ręcznej.' },
  { id: '29-korekty-i-prompty', as: 'inspektor', go: '/admin/eval', act: hold(1500), flow: 'Metryki i ekonomia', desc: 'Korekty wprowadzane przez ludzi i zmiany promptów agentów, każda z historią.' },
  { id: '30-zespoly-ludzie-i-agenci', as: 'prezeska', go: '/zespoly', act: hold(1500), flow: 'Organizacja', desc: 'Zespoły mieszane: ludzie i agenci AI pracują obok siebie, z rolami w zespole.' },
  { id: '31-ksiazka-adresowa', as: 'handlowiec', go: '/ksiazka-adresowa', act: hold(1500), flow: 'Organizacja', desc: 'Książka adresowa: ludzie, agenci AI i skrzynki funkcjonalne w jednym katalogu.' },
  { id: '32-rola-admin-menu', as: 'administrator', go: '/', ready: 'Pulpit', flow: 'Dostęp i role', desc: 'Widok administratora: pełne menu z Ustawieniami, Zgodnością i Zastępstwami.' },
  { id: '33-rola-viewer-menu', as: 'audytor', go: '/', ready: 'Pulpit', flow: 'Dostęp i role', desc: 'Widok zwykłego użytkownika (viewer): menu ograniczone do tego, co wolno tej roli.' },
  { id: '34-rola-viewer-brak-dostepu-ustawienia', as: 'audytor', go: '/ustawienia', act: hold(1000), flow: 'Dostęp i role', desc: 'Próba wejścia w Ustawienia przez użytkownika bez uprawnień administratora: dostęp odrzucony.' },
  { id: '35-zgloszenie-nieprawidlowosci-publiczne', go: '/zgloszenie', act: hold(800), flow: 'Zgodność i audyt', desc: 'Publiczny, anonimowy kanał zgłaszania nieprawidłowości, dostępny bez logowania.' },
];

const log = (m: string): void => void process.stdout.write(`${m}\n`);
mkdirSync(OUT, { recursive: true });
const browser = await launch();
const done: { id: string; desc: string; flow: string; files: string[] }[] = [];
for (const s of SHOTS.filter((x) => only.length === 0 || only.some((o) => x.id.startsWith(o)))) {
  const files: string[] = [];
  for (const theme of s.themes ?? (['jasny', 'ciemny'] as const)) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, colorScheme: theme === 'jasny' ? 'light' : 'dark', locale: 'pl-PL' });
    await install(ctx);
    const page = await ctx.newPage();
    try {
      if (s.as) await login(page, s.as);
      if (s.go) {
        await page.goto(`${BASE}${s.go}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !/Wczytywanie|Przygotowywanie/.test(document.body.innerText), undefined, { timeout: 10_000 }).catch(() => undefined);
      }
      if (s.ready) await page.getByText(s.ready).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => log(`  (brak tekstu ${s.ready})`));
      if (s.act) await s.act(page);
      await page.waitForFunction(() => Array.from(document.images).every((i) => i.complete), undefined, { timeout: 4_000 }).catch(() => undefined);
      await page.waitForTimeout(1200);
      const f = `${s.id}-${theme}.png`;
      await page.screenshot({ path: join(OUT, f) });
      files.push(f);
      if (s.id === '20-kill-switch-wlaczony') {
        await click(page, page.getByRole('button', { name: 'Wyłącz kill-switch' }));
        await page.getByLabel('Powód').fill('koniec ćwiczenia').catch(() => undefined);
        await click(page, page.getByRole('button', { name: 'Potwierdzam' }));
        await page.waitForTimeout(800);
      }
    } catch (e) {
      log(`  (${s.id}/${theme}: ${(e as Error).message.split('\n')[0]})`);
    }
    await ctx.close();
  }
  log(`${s.id}: ${files.length}`);
  done.push({ id: s.id, desc: s.desc, flow: s.flow, files });
}
await browser.close();
writeFileSync(join(OUT, '.gallery.json'), JSON.stringify(done, null, 1));
log(`Zrzutów: ${done.reduce((n, d) => n + d.files.length, 0)}`);
