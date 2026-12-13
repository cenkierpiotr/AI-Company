// Scenariusze 8 filmów (plan fali 45, sekcja 3). Gdy funkcja nie ma UI, pokazujemy najbliższy dostępny ekran.
import { click, type Ctx, type Film, type Step } from './lib.ts';

const TASK = '33333333-3333-4333-8333-333333333333';
const DEMO_TASK = '44444444-4444-4444-8444-444444444444';
const BASE = `http://127.0.0.1:${process.env['E2E_PORT'] ?? 3101}`;

// Wybiera pozycję skrzynki danego typu, której szkic zawiera tekst (kolejność pozycji nie jest stała).
const pick = (name: RegExp, text: string, reverse = false) => async ({ page }: Ctx): Promise<void> => {
  const items = page.getByRole('button', { name });
  await items.first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  const n = await items.count();
  for (let k = 0; k < n; k += 1) {
    const i = reverse ? n - 1 - k : k;
    await click(page, items.nth(i));
    await page.waitForTimeout(500);
    const body = await page.getByTestId('draft-body').first().innerText().catch(() => '');
    if (body.includes(text)) return;
  }
};
const hold = (ms: number) => async ({ page }: Ctx): Promise<void> => {
  await page.waitForTimeout(ms);
};
// Płynne przewijanie w dół (px łącznie, w n krokach), żeby widz zdążył przeczytać.
const scrollDown = (px: number, n: number) => async ({ page }: Ctx): Promise<void> => {
  for (let i = 0; i < n; i += 1) {
    await page.mouse.wheel(0, px / n);
    await page.waitForTimeout(500);
  }
};
const openAll = async ({ page }: Ctx): Promise<void> => {
  for (const n of ['Podgląd skutku', 'Dane źródłowe']) await click(page, page.getByRole('button', { name: n }));
};
const openSection = (name: string) => async ({ page }: Ctx): Promise<void> => {
  await click(page, page.getByRole('button', { name }));
};
const approve = async ({ page }: Ctx): Promise<void> => {
  // Tarcie poznawcze: przycisk odblokowuje się po otwarciu sekcji i minimalnym czasie.
  const btn = page.getByRole('button', { name: 'Zatwierdź', exact: true });
  for (let i = 0; i < 30 && (await btn.first().isDisabled().catch(() => true)); i += 1) await page.waitForTimeout(400);
  await click(page, page.getByRole('button', { name: 'Zatwierdź', exact: true }));
};
const stepEvent = (seq: number, kind: 'tool_call' | 'final', label: string) => async ({ page }: Ctx): Promise<void> => {
  await page.request.post(`${BASE}/e2e/step`, { data: { task_id: TASK, seq, kind, label } });
};
const resetSteps = async ({ page }: Ctx): Promise<void> => {
  await page.request.post(`${BASE}/e2e/step-reset`, { data: { task_id: TASK } });
};

const inbox = (as: string): Step[] => [{ as, go: '/inbox', shot: 'skrzynka-decyzji', caption: 0 }];
const pickAll = (name: RegExp, text: string, reverse = false) => async (c: Ctx): Promise<void> => {
  await pick(name, text, reverse)(c);
  await openAll(c);
};

export const FILMS: Film[] = [
  {
    id: '1-ksef',
    title: 'Faktura KSeF w kilka chwil',
    steps: [
      ...inbox('ksiegowa'),
      { act: pick(/Płatność/, 'Hurtownia Zielona Dolina'), shot: 'faktura-szkic', caption: 1 },
      { act: openSection('Podgląd skutku'), shot: 'podglad-skutku', caption: 2 },
      { act: openSection('Dane źródłowe'), shot: 'dane-zrodlowe' },
      { act: approve, mutating: true, shot: 'po-zatwierdzeniu', caption: 3 },
      { go: `/tasks/${DEMO_TASK}/stepper`, shot: 'przebieg-agenta' },
      { go: '/dokumenty', shot: 'rejestr-dokumentow' },
    ],
  },
  {
    id: '2-lead-oferta',
    title: 'Od zapytania do oferty bez przepisywania',
    steps: [
      ...inbox('handlowiec'),
      { act: pick(/Odpowiedź e-mail/, 'Zapytanie ofertowe 71/2026'), shot: 'oferta-szkic', caption: 1 },
      { go: '/ksiazka-adresowa', shot: 'ksiazka-adresowa', caption: 2 },
      { go: '/inbox', act: pickAll(/Odpowiedź e-mail/, 'Zapytanie ofertowe 71/2026'), shot: 'oferta-zgoda' },
      { act: approve, mutating: true, shot: 'oferta-zatwierdzona', caption: 3 },
      { go: '/zespoly', shot: 'zespoly' },
    ],
  },
  {
    id: '3-telefon-sms',
    title: 'Telefon i SMS pod kontrolą',
    steps: [
      // Napis 0 stoi nad formularzem zgłoszenia (przyjęcie zgłoszenia), potem skrzynka ze szkicem.
      { as: 'konsultantka', go: '/zgloszenie', shot: 'zgloszenie-klienta', caption: 0 },
      { go: '/inbox', act: pickAll(/Odpowiedź e-mail/, 'Status zgłoszenia 188'), shot: 'draft-sms', caption: 1 },
      { act: approve, mutating: true, shot: 'wyslano', caption: 2 },
      { go: '/ksiazka-adresowa', shot: 'kolejki-i-kontakty', caption: 3 },
      { go: '/zespoly', shot: 'zespol-obslugi' },
    ],
  },
  {
    id: '4-rodo',
    title: 'RODO i zgodność na autopilocie',
    steps: [
      { as: 'inspektor', go: '/admin/compliance', act: hold(3500), shot: 'rejestr-compliance', caption: 0 },
      { act: scrollDown(650, 5), shot: 'dostawcy-umowy', caption: 1 },
      { act: hold(3000) },
      { go: '/compliance/whistle', act: hold(4000), shot: 'zgloszenia-compliance', caption: 2 },
      { go: '/ai-literacy', act: hold(4000), shot: 'szkolenie-ai', caption: 3 },
    ],
  },
  {
    id: '5-szef',
    title: 'Szef widzi wszystko',
    steps: [
      // Najpierw wybór pozycji (z hakiem na ekranie), dopiero potem napis 0: nie wisi nad inną pozycją skrzynki.
      { as: 'prezeska', go: '/inbox', act: pickAll(/Zadanie/, 'Zatwierdź budżet AI', true) },
      { ready: 'Zatwierdź budżet AI', act: hold(2200), shot: 'budzet-ai', caption: 0 },
      { go: '/admin/metryki', act: hold(3500), shot: 'metryki-decyzji', caption: 1 },
      { go: '/admin/ekonomia', shot: 'ekonomia-ai' },
      { go: '/zespoly', act: hold(3500), shot: 'zespoly-uprawnienia', caption: 2 },
      {
        go: '/admin/ekonomia',
        act: async ({ page }) => {
          if (await click(page, page.getByRole('button', { name: 'Włącz kill-switch' }))) {
            await page.getByLabel('Powód').fill('pokaz marketingowy');
            await click(page, page.getByRole('button', { name: 'Potwierdzam' }));
          }
        },
        mutating: true,
        shot: 'kill-switch-wlaczony',
        caption: 3,
      },
      {
        act: async ({ page }) => {
          if (await click(page, page.getByRole('button', { name: 'Wyłącz kill-switch' }))) {
            await page.getByLabel('Powód').fill('koniec pokazu');
            await click(page, page.getByRole('button', { name: 'Potwierdzam' }));
          }
        },
        mutating: true,
        shot: 'kill-switch-wylaczony',
      },
    ],
  },
  {
    id: '6-audyt',
    title: 'Audyt nie do podrobienia',
    steps: [
      { as: 'audytor', go: '/dokumenty', act: hold(3000), shot: 'dokumenty-dowody', caption: 0 },
      { go: '/dokumenty/d2', act: hold(3500), shot: 'dowod-procedura', caption: 1 },
      { go: '/dokumenty/d3', act: hold(3000), shot: 'dowod-umowa' },
      { go: `/tasks/${DEMO_TASK}/stepper`, act: hold(4500), shot: 'slad-agenta', caption: 2 },
      { go: '/dokumenty/d6', act: hold(2500), shot: 'raport-audytowy', caption: 3 },
      { act: scrollDown(500, 6), shot: 'lancuch-wersji' },
      { act: hold(5500) },
    ],
  },
  {
    id: '7-awaria',
    title: 'Awaria? Odtwarzamy bez duplikatów',
    steps: [
      // Napis 0 stoi nad otwartym dokumentem d5 (procedura odtwarzania), nie nad listą.
      { as: 'administrator', go: '/dokumenty/d5', act: hold(3000), shot: 'procedura-odtwarzania', caption: 0 },
      // Reset i pierwszy krok przed wejściem na ekran krokowy, żeby nie nagrywać pustego ekranu.
      { act: async (c) => { await resetSteps(c); await stepEvent(1, 'tool_call', 'Wykryto restart usługi')(c); }, mutating: true },
      { go: `/tasks/${TASK}/stepper`, ready: 'Wykryto restart usługi', shot: 'krok-restart', caption: 1 },
      { act: stepEvent(2, 'tool_call', 'Wznowienie bez duplikatów'), shot: 'krok-wznowienie', caption: 2 },
      { act: stepEvent(3, 'final', 'Odtworzono, audyt zapisany'), shot: 'krok-final', caption: 3 },
      { go: '/admin/compliance', shot: 'rejestr-po-awarii' },
    ],
  },
];

// Film 8: dzień firmy, 9 ról (po jednym ekranie na rolę).
const DAY: Array<[string, string, string, ((c: Ctx) => Promise<void>) | undefined]> = [
  ['prezeska', '/admin/ekonomia', 'zarzad', undefined],
  ['handlowiec', '/inbox', 'sprzedaz', pickAll(/Odpowiedź e-mail/, 'Zapytanie ofertowe 72/2026')],
  ['ksiegowa', '/inbox', 'finanse', pickAll(/Płatność/, 'Drukarnia Nadwiślańska')],
  ['konsultantka', '/ksiazka-adresowa', 'obsluga', undefined],
  ['hr', '/ai-literacy', 'hr', undefined],
  ['kupiec', '/inbox', 'zakupy', pickAll(/Płatność/, 'Meble Biurowe Północ')],
  ['inspektor', '/admin/compliance', 'compliance', undefined],
  ['administrator', '/zespoly', 'it', undefined],
  ['audytor', '/dokumenty', 'audyt', undefined],
];
FILMS.push({
  id: '8-dzien-firmy',
  title: 'Jeden dzień firmy, dziewięć ról',
  steps: DAY.map(([as, go, shot, act], i): Step => ({ as, go, ...(act ? { act } : {}), shot: `rola-${shot}`, caption: Math.floor(i / 3) })).concat([{ go: '/zespoly', act: hold(2500), caption: 3 }]),
});

// Filmy 9-13 (galeria perspektyw): pulpit, AI HR, działy, windykacja i księgowość, ustawienia i role.
const fillQuery = (fields: Record<string, string>) => async ({ page }: Ctx): Promise<void> => {
  for (const [label, v] of Object.entries(fields)) await page.getByLabel(label).first().fill(v).catch(() => undefined);
  await click(page, page.getByRole('button', { name: 'Pokaż' }));
  await page.waitForTimeout(1200);
};
FILMS.push(
  {
    id: '9-pulpit-poranny-raport',
    title: 'Pulpit prezeski i poranny raport',
    steps: [
      { as: 'prezeska', go: '/', ready: 'Pulpit', act: hold(3500), shot: 'pulpit', caption: 0 },
      { act: scrollDown(500, 5), caption: 1 },
      { act: scrollDown(700, 6), shot: 'pulpit-ai-ceo', caption: 2 },
      { go: '/inbox', act: hold(3500), shot: 'czeka-na-twoje-tak', caption: 3 },
    ],
  },
  {
    id: '10-ai-hr',
    title: 'AI HR: zatrudniasz agenta jak pracownika',
    steps: [
      { as: 'hr', go: '/ai-hr', ready: 'Persony', act: hold(3500), shot: 'persony', caption: 0 },
      { act: scrollDown(500, 4), shot: 'szkice-rol', caption: 1 },
      { as: 'prezeska', go: '/inbox', act: pickAll(/Zadanie/, 'Zatrudnienie agenta AI'), shot: 'zatrudnienie-do-zgody', caption: 2 },
      { act: approve, mutating: true, shot: 'zatrudnienie-zatwierdzone', caption: 3 },
    ],
  },
  {
    id: '11-dzialy',
    title: 'Działy CMO, CRO, COO, CFO',
    steps: [
      { as: 'handlowiec', go: '/sprzedaz/marketing', act: fillQuery({ 'Identyfikator kampanii': 'newsletter-grudniowy' }), shot: 'cmo', caption: 0 },
      { go: '/sprzedaz/crm', act: fillQuery({ 'Cel zgody (marketing lub sales)': 'sales' }), shot: 'cro', caption: 1 },
      { as: 'konsultantka', go: '/support', ready: 'Zgłoszenia', act: hold(3000), shot: 'coo', caption: 2 },
      { as: 'ksiegowa', go: '/finanse/ksiega', act: fillQuery({ 'Okres (RRRR-MM)': '2026-12' }), shot: 'cfo', caption: 3 },
    ],
  },
  {
    id: '12-windykacja-ksiegowosc',
    title: 'Windykacja i księgowość jako szkice',
    steps: [
      { as: 'ksiegowa', go: '/sprzedaz/windykacja', act: fillQuery({ 'Na dzień': '2026-12-09' }), shot: 'naleznosci', caption: 0 },
      { go: '/inbox', act: pickAll(/Odpowiedź e-mail/, 'Przypomnienie o płatności'), shot: 'monit-szkic', caption: 1 },
      { act: approve, mutating: true, shot: 'monit-zatwierdzony', caption: 2 },
      { act: pickAll(/Zadanie/, 'Draft zapisu księgowego'), shot: 'zapis-ksiegowy-draft', caption: 3 },
    ],
  },
  {
    id: '13-ustawienia-i-role',
    title: 'Ustawienia, integracje i role',
    steps: [
      { as: 'administrator', go: '/ustawienia', ready: 'Ustawienia', act: hold(3500), shot: 'ustawienia', caption: 0 },
      { act: scrollDown(600, 5), shot: 'przelaczniki', caption: 1 },
      { as: 'audytor', go: '/', ready: 'Pulpit', act: hold(3000), shot: 'rola-viewer', caption: 2 },
      { go: '/ustawienia', act: hold(3500), shot: 'brak-dostepu', caption: 3 },
    ],
  },
);
