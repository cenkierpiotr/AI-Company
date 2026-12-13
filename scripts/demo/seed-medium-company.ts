// Seed syntetycznej firmy fikcyjnej "Medium Company" (fala 45, materiały marketingowe).
// Wszystkie dane są wymyślone: nazwy, NIP-y testowe, adresy i kwoty nie dotyczą żadnej prawdziwej firmy.
// Hasło wyłącznie z argumentu (w harnessie e2e: E2E_PASSWORD), nic w repo. Seed jest idempotentny:
// istniejące loginy są pomijane, pozycje skrzynki mają stałe intentId (enqueue pomija duplikaty).
// Użycie: apps/web/e2e/server.ts przy E2E_SEED_COMPANY=1 (magazyny w pamięci), tylko staging i e2e.
import { createHash, randomUUID } from 'node:crypto';
import { INTENT_EMAIL_DRAFT_REPLY, INTENT_PAYMENT_PREPARE, INTENT_TASK_CREATE } from '../../packages/contracts/src/subjects.js';

export type CompanyRole = 'admin' | 'approver' | 'viewer' | 'compliance';

export interface CompanyPersona {
  login: string;
  role: CompanyRole;
  /** Pion firmy. */
  unit: string;
  /** Nazwa persony (wymyślona). */
  title: string;
}

export const COMPANY_NAME = 'Medium Company Handel i Usługi Sp. z o.o.';
/** NIP testowy (nieprawidłowa suma kontrolna celowo, nie istnieje w rejestrach). */
export const COMPANY_NIP = '0000000000';

export const PERSONAS: readonly CompanyPersona[] = [
  { login: 'prezeska', role: 'admin', unit: 'Zarząd', title: 'Prezeska' },
  { login: 'handlowiec', role: 'approver', unit: 'Sprzedaż', title: 'Handlowiec' },
  { login: 'ksiegowa', role: 'approver', unit: 'Finanse', title: 'Główna księgowa' },
  { login: 'konsultantka', role: 'approver', unit: 'Obsługa klienta', title: 'Konsultantka' },
  { login: 'hr', role: 'approver', unit: 'HR', title: 'Specjalistka HR' },
  { login: 'kupiec', role: 'approver', unit: 'Zakupy', title: 'Kupiec' },
  { login: 'inspektor', role: 'admin', unit: 'Compliance', title: 'Inspektor RODO' },
  { login: 'administrator', role: 'admin', unit: 'IT', title: 'Administrator' },
  { login: 'audytor', role: 'viewer', unit: 'Audyt', title: 'Audytor' },
];

export interface SeedAccountStore {
  findByLogin(login: string): Promise<unknown>;
  add(a: { id: string; personId: string; login: string; role: CompanyRole; isActive: boolean; passwordHash: string }): void;
}

export interface SeedInboxStore {
  enqueue(item: {
    intentId: string;
    agentId: string;
    type: string;
    requiresContentPreview: boolean;
    taint: 'trusted' | 'internal' | 'untrusted';
    payload: Record<string, unknown>;
  }): Promise<void>;
}

interface Row {
  ref: string;
  type: string;
  taint: 'trusted' | 'internal' | 'untrusted';
  preview: boolean;
  payload: Record<string, unknown>;
}

/** Pozycje do zatwierdzenia przez persony (HITL), w pełni wymyślone. */
export const COMPANY_ITEMS: readonly Row[] = [
  {
    ref: 'ksef-faktura-0412',
    type: INTENT_PAYMENT_PREPARE,
    taint: 'internal',
    preview: false,
    payload: { recipient: 'Hurtownia Zielona Dolina Sp. z o.o.', iban: 'PL00000000000000000000000001', amount: 4280.9, currency: '', title: 'Faktura KSeF FV/2026/12/0412' },
  },
  {
    ref: 'ksef-faktura-0413',
    type: INTENT_PAYMENT_PREPARE,
    taint: 'internal',
    preview: false,
    payload: { recipient: 'Drukarnia Nadwiślańska S.A.', iban: 'PL00000000000000000000000002', amount: 1890, currency: '', title: 'Faktura KSeF FV/2026/12/0413' },
  },
  {
    ref: 'oferta-lead-0071',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'zakupy@klient-przyklad.test',
      subject: 'Re: Zapytanie ofertowe 71/2026',
      body: 'Dzień dobry,\n\ndziękujemy za zapytanie. W załączeniu oferta na 40 kompletów materiałów biurowych, termin dostawy 5 dni roboczych.\nPozdrawiam,\nMarek Zawadzki, Medium Company',
    },
  },
  {
    ref: 'followup-lead-0071',
    type: INTENT_TASK_CREATE,
    taint: 'trusted',
    preview: false,
    payload: { title: 'Follow-up do oferty 71/2026', description: 'Zadzwoń do klienta po 3 dniach roboczych.', due: '2026-12-10' },
  },
  {
    ref: 'sms-klient-0188',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'klient.demo@klient-przyklad.test',
      subject: 'Status zgłoszenia 188 (SMS i e-mail)',
      body: 'Dzień dobry,\n\nPaczka z zamówienia 188 została nadana, numer przesyłki przekażemy w osobnej wiadomości.\nKarolina Lis, Medium Company',
    },
  },
  {
    ref: 'zamowienie-0903',
    type: INTENT_PAYMENT_PREPARE,
    taint: 'internal',
    preview: false,
    payload: { recipient: 'Meble Biurowe Północ Sp. z o.o.', iban: 'PL00000000000000000000000003', amount: 14900, currency: '', title: 'Zamówienie ZK/0903' },
  },
  {
    ref: 'onboarding-hr-0021',
    type: INTENT_TASK_CREATE,
    taint: 'trusted',
    preview: false,
    payload: { title: 'Onboarding: nowa osoba w dziale sprzedaży', description: 'Przygotuj umowę, szkolenie ai-literacy i konto.', due: '2026-12-12' },
  },
  {
    ref: 'rodo-wniosek-0007',
    type: INTENT_TASK_CREATE,
    taint: 'untrusted',
    preview: false,
    payload: { title: 'Wniosek podmiotu danych 7/2026', description: 'Prośba o usunięcie danych kontaktowych (dane wymyślone).', due: '2026-12-15' },
  },
  {
    ref: 'oferta-lead-0072',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'biuro@hotel-przyklad.test',
      subject: 'Re: Zapytanie ofertowe 72/2026',
      body: 'Dzień dobry,\n\nprzesyłamy ofertę na wyposażenie recepcji i sali konferencyjnej. Proponujemy dwie wersje wykończenia, termin realizacji do uzgodnienia.\nPozdrawiam,\nMarek Zawadzki, Medium Company',
    },
  },
  {
    ref: 'ksef-faktura-0414',
    type: INTENT_PAYMENT_PREPARE,
    taint: 'internal',
    preview: false,
    payload: { recipient: 'Transport Szybki Sp. z o.o.', iban: 'PL00000000000000000000000004', amount: 760.4, currency: '', title: 'Faktura KSeF FV/2026/12/0414' },
  },
  {
    ref: 'sms-klient-0191',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'zamowienia@sklep-przyklad.test',
      subject: 'Potwierdzenie terminu dostawy 191 (SMS i e-mail)',
      body: 'Dzień dobry,\n\npotwierdzamy dostawę zamówienia 191 na czwartek, w godzinach 9:00-13:00. Kierowca zadzwoni godzinę wcześniej.\nKarolina Lis, Medium Company',
    },
  },
  {
    ref: 'spotkanie-zarzad-12',
    type: INTENT_TASK_CREATE,
    taint: 'trusted',
    preview: false,
    payload: { title: 'Przygotuj podsumowanie tygodnia dla zarządu', description: 'KPI sprzedaży, otwarte faktury, zgłoszenia klientów.', due: '2026-12-11' },
  },
  {
    ref: 'budzet-ai-12',
    type: INTENT_TASK_CREATE,
    taint: 'internal',
    preview: false,
    payload: { title: 'Zatwierdź budżet AI na grudzień', description: 'Limit dzienny na agenta i podział na piony.', due: '2026-12-08' },
  },
  {
    ref: 'windykacja-0388',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'ksiegowosc@odbiorca-przyklad.test',
      subject: 'Przypomnienie o płatności faktury FV/2026/11/0388',
      body: 'Dzień dobry,\n\nuprzejmie przypominamy o terminie płatności faktury FV/2026/11/0388, który minął 9 dni temu. Jeśli płatność została już zrealizowana, prosimy zignorować tę wiadomość.\nEwa Nowicka, Medium Company',
    },
  },
  {
    ref: 'windykacja-0391',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'rozliczenia@sklep-przyklad.test',
      subject: 'Wezwanie do zapłaty: faktura FV/2026/11/0391',
      body: 'Dzień dobry,\n\nfaktura FV/2026/11/0391 jest przeterminowana o 21 dni. Prosimy o uregulowanie należności w ciągu 7 dni albo o kontakt w sprawie propozycji ugody.\nEwa Nowicka, Medium Company',
    },
  },
  {
    ref: 'ksiegowanie-0412',
    type: INTENT_TASK_CREATE,
    taint: 'internal',
    preview: false,
    payload: { title: 'Draft zapisu księgowego: faktura FV/2026/12/0412', description: 'Zapis na kontach kosztów i rozrachunków, do zatwierdzenia przez księgową.', due: '2026-12-10' },
  },
  {
    ref: 'zatrudnienie-agenta-windykacji',
    type: INTENT_TASK_CREATE,
    taint: 'trusted',
    preview: false,
    payload: { title: 'Zatrudnienie agenta AI: Asystent windykacji', description: 'Szkic roli z wywiadu SIPOC, persona i akredytacje do zatwierdzenia przez człowieka.', due: '2026-12-11' },
  },
  {
    ref: 'kampania-newsletter-12',
    type: INTENT_EMAIL_DRAFT_REPLY,
    taint: 'internal',
    preview: true,
    payload: {
      to: 'lista-marketing@medium-company.test',
      subject: 'Newsletter grudniowy (kampania do zatwierdzenia)',
      body: 'Dzień dobry,\n\nw grudniu uruchamiamy nowy katalog materiałów biurowych. Wysyłka tylko do kontaktów z ważną zgodą marketingową.\nZespół Medium Company',
    },
  },
  {
    ref: 'erp-kwarantanna-2',
    type: INTENT_TASK_CREATE,
    taint: 'internal',
    preview: false,
    payload: { title: 'Import z ERP: 2 rekordy w kwarantannie', description: 'Rozbieżność NIP kontrahenta, sprawdź i zdecyduj.', due: '2026-12-10' },
  },
];

const stableUuid = (seed: string): string => {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export interface SeedResult {
  accountsAdded: number;
  itemsEnqueued: number;
}

/** Idempotentny seed kont i pozycji skrzynki. `passwordHash` liczy wywołujący (hashPassword z core). */
export async function seedMediumCompany(deps: {
  accounts: SeedAccountStore;
  inbox: SeedInboxStore;
  passwordHash: string;
  agentId?: string;
}): Promise<SeedResult> {
  let accountsAdded = 0;
  for (const p of PERSONAS) {
    if (await deps.accounts.findByLogin(p.login)) continue;
    deps.accounts.add({ id: randomUUID(), personId: randomUUID(), login: p.login, role: p.role, isActive: true, passwordHash: deps.passwordHash });
    accountsAdded += 1;
  }
  // Bez jawnego agentId pozycje rozdzielamy na kilku stabilnych agentow, zeby skrzynka nie pokazywala jednej twarzy przy kazdej pozycji.
  const pool = Array.from({ length: 7 }, (_, i) => stableUuid(`medium-company-agent-${i}`));
  for (const [idx, r] of COMPANY_ITEMS.entries()) {
    const agentId = deps.agentId ?? pool[idx % pool.length] ?? stableUuid('medium-company-agent');
    await deps.inbox.enqueue({ intentId: stableUuid(`medium-company:${r.ref}`), agentId, type: r.type, requiresContentPreview: r.preview, taint: r.taint, payload: r.payload });
  }
  return { accountsAdded, itemsEnqueued: COMPANY_ITEMS.length };
}
