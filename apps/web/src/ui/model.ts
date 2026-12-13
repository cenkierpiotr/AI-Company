import { SystemClock } from '@acos/contracts';
import { portraitFor, portraitSrc } from './agent-identity';
import type { DashboardDto } from '../dashboard/model';

// Logika "gry" (czysta, testowalna): poziom firmy, XP, odznaki i następny krok liczone wyłącznie z danych Pulpitu.

/** Progi XP kolejnych poziomów (poziom = liczba progów, których XP nie przekracza). Maksymalnie 10. */
export const LEVEL_THRESHOLDS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3200] as const;

/** XP: 10 za każdą rozstrzygniętą decyzję, 25 za każdego aktywnego agenta, 50 za dostępny raport ekonomii. */
export function companyXp(d: DashboardDto): number {
  const decided = d.agents.reduce((a, x) => a + x.decided, 0);
  return decided * 10 + (d.kpi.ai_agents ?? d.agents.length) * 25 + (d.economics ? 50 : 0);
}

export interface LevelInfo {
  level: number;
  xp: number;
  /** XP na początku bieżącego poziomu. */
  floor: number;
  /** XP wymagane do następnego poziomu (null na poziomie maksymalnym). */
  next: number | null;
  /** Postęp w bieżącym poziomie, 0-100 (całkowity). */
  percent: number;
}

export function levelFromXp(xp: number): LevelInfo {
  const safe = Math.max(0, Math.floor(xp));
  let level = 1;
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) if (safe >= (LEVEL_THRESHOLDS[i] ?? 0)) level = i + 1;
  const floor = LEVEL_THRESHOLDS[level - 1] ?? 0;
  const next = LEVEL_THRESHOLDS[level] ?? null;
  const percent = next === null ? 100 : Math.min(100, Math.floor(((safe - floor) / (next - floor)) * 100));
  return { level, xp: safe, floor, next, percent };
}

export function companyLevel(d: DashboardDto): LevelInfo {
  return levelFromXp(companyXp(d));
}

export type BadgeIcon = 'flag' | 'check' | 'broom' | 'team' | 'chart' | 'ten' | 'hundred' | 'crowd' | 'sun' | 'brain' | 'bolt' | 'star';
export type Rarity = 'zwykła' | 'rzadka' | 'epicka';

export interface Achievement {
  key: string;
  label: string;
  /** Warunek zdobycia, widoczny wprost (nie tylko w podpowiedzi). */
  hint: string;
  earned: boolean;
  icon: BadgeIcon;
  rarity: Rarity;
  /** Postęp do odznaki, np. 2 z 3 agentów. */
  progress?: { value: number; max: number };
}

/** Odznaki wyliczane z realnych danych; zablokowane pokazują, jak je zdobyć i ile brakuje. */
export function achievements(d: DashboardDto): Achievement[] {
  const decided = d.agents.reduce((a, x) => a + x.decided, 0);
  const agents = d.kpi.ai_agents ?? d.agents.length;
  const saved = d.economics?.timeSavedVsBaseline ?? 0;
  const med = d.economics?.medianSecondsPerDecision ?? null;
  const prog = (value: number, max: number) => ({ value: Math.min(value, max), max });
  return [
    { key: 'start', label: 'Start', hint: 'Pierwszy agent złożył pozycję do skrzynki.', earned: agents >= 1, icon: 'flag', rarity: 'zwykła', progress: prog(agents, 1) },
    { key: 'decyzja', label: 'Decyzja', hint: 'Rozstrzygnij pierwszą pozycję w skrzynce.', earned: decided >= 1, icon: 'check', rarity: 'zwykła', progress: prog(decided, 1) },
    { key: 'porzadek', label: 'Porządek', hint: 'Opróżnij skrzynkę po przynajmniej jednej decyzji.', earned: decided >= 1 && d.kpi.waiting_count === 0, icon: 'broom', rarity: 'rzadka' },
    { key: 'zespol', label: 'Zespół', hint: 'Miej co najmniej 3 aktywnych agentów.', earned: agents >= 3, icon: 'team', rarity: 'zwykła', progress: prog(agents, 3) },
    { key: 'liczby', label: 'Liczby', hint: 'Zbierz dane do raportu ekonomii decyzji.', earned: d.economics !== null, icon: 'chart', rarity: 'zwykła' },
    { key: 'dziesiatka', label: 'Dziesiątka', hint: 'Rozstrzygnij 10 decyzji.', earned: decided >= 10, icon: 'ten', rarity: 'zwykła', progress: prog(decided, 10) },
    { key: 'setka', label: 'Setka', hint: 'Rozstrzygnij 100 decyzji.', earned: decided >= 100, icon: 'hundred', rarity: 'epicka', progress: prog(decided, 100) },
    { key: 'duzy-zespol', label: 'Duży zespół', hint: 'Miej co najmniej 6 aktywnych agentów.', earned: agents >= 6, icon: 'crowd', rarity: 'rzadka', progress: prog(agents, 6) },
    { key: 'raport', label: 'Pierwszy raport', hint: 'Otrzymaj poranny raport od agentów.', earned: d.morning_report !== null, icon: 'sun', rarity: 'zwykła' },
    { key: 'mozg', label: 'Mózg firmy', hint: 'AI CEO przygotował pierwszą rekomendację.', earned: d.ai_ceo !== null, icon: 'brain', rarity: 'rzadka' },
    { key: 'szybki', label: 'Szybka ręka', hint: 'Mediana czasu na decyzję poniżej 60 sekund.', earned: med !== null && med < 60, icon: 'bolt', rarity: 'rzadka' },
    { key: 'oszczednosc', label: 'Oszczędność', hint: 'Zaoszczędź co najmniej połowę czasu względem pracy ręcznej.', earned: saved >= 0.5, icon: 'star', rarity: 'epicka' },
  ];
}

export interface NextStep {
  title: string;
  text: string;
  href: string;
  cta: string;
}

/** Jeden następny krok na ekran (zasada przewodnika). */
export function nextStep(d: DashboardDto): NextStep {
  if (d.kpi.waiting_count > 0) {
    return {
      title: `Sprawdź ${d.kpi.waiting_count} ${d.kpi.waiting_count === 1 ? 'decyzję' : 'decyzje'} w Skrzynce`,
      text: 'Każda zatwierdzona pozycja zbliża firmę do kolejnego poziomu.',
      href: '/inbox',
      cta: 'Przejdź do skrzynki',
    };
  }
  if ((d.kpi.ai_agents ?? d.agents.length) === 0) {
    return { title: 'Zatrudnij pierwszego agenta', text: 'Kreator poprowadzi Cię krok po kroku. Zatrudnienie zawsze wymaga Twojej zgody.', href: '/ai-hr', cta: 'Otwórz AI HR' };
  }
  return { title: 'Zajrzyj do biura firmy', text: 'Zobacz, nad czym pracują agenci i kto ma wolne miejsce.', href: '/biuro', cta: 'Otwórz biuro' };
}

/** Deterministyczne zdjęcie z puli 1000 syntetycznych portretów (public/ui/avatars). */
export function poolAvatarSrc(id: string): string {
  return portraitSrc(portraitFor(id).n, 96);
}

export type AgentStatus = 'active' | 'idle' | 'waiting';
export const STATUS_LABEL: Record<AgentStatus, string> = { active: 'aktywny', idle: 'bezczynny', waiting: 'czeka na zgodę' };

export type OfficeZone = 'CMO' | 'CRO' | 'COO' | 'CFO';
export const OFFICE_ZONES: readonly { code: OfficeZone; name: string }[] = [
  { code: 'CMO', name: 'Marketing' },
  { code: 'CRO', name: 'Sprzedaż' },
  { code: 'COO', name: 'Operacje' },
  { code: 'CFO', name: 'Finanse' },
];

/** Przypisanie nazwy działu (z szkicu roli lub persony) do strefy biura. */
export function officeZone(department: string | null | undefined): OfficeZone {
  const d = (department ?? '').toLocaleLowerCase('pl-PL');
  if (/market/.test(d)) return 'CMO';
  if (/sprzeda|obsług|obslug|klient|crm/.test(d)) return 'CRO';
  if (/finans|księg|kseg|windyk|płac|place|audyt|budżet|budzet/.test(d)) return 'CFO';
  return 'COO';
}

export interface OnboardingStep { key: string; title: string; text: string; href: string; cta: string; done: boolean }

/** Kroki wdrożenia; stan "zrobione" wynika z danych Pulpitu (brak danych = nic nie zrobione). */
export function onboardingSteps(d: DashboardDto | undefined): OnboardingStep[] {
  const agents = d ? (d.kpi.ai_agents ?? d.agents.length) : 0;
  const decided = d ? d.agents.reduce((a, x) => a + x.decided, 0) : 0;
  return [
    { key: 'team', title: 'Zatrudnij pierwszego agenta', text: 'Wybierz rolę i personę. Zatrudnienie zawsze wymaga Twojej zgody.', href: '/ai-hr', cta: 'Otwórz AI HR', done: agents >= 1 },
    { key: 'inbox', title: 'Zajrzyj do Skrzynki', text: 'Tu agenci proszą o Twoje tak. Nic nie wychodzi na zewnątrz bez zgody.', href: '/inbox', cta: 'Przejdź do skrzynki', done: decided >= 1 },
    { key: 'office', title: 'Obejrzyj biuro firmy', text: 'Zobacz działy i agentów w jednym miejscu.', href: '/biuro', cta: 'Otwórz biuro', done: false },
    { key: 'safety', title: 'Poznaj zabezpieczenia', text: 'Kill switch zatrzymuje wszystkich agentów jednym przyciskiem STOP u góry ekranu. Przełączniki integracji ustawisz w Ustawieniach.', href: '/ustawienia', cta: 'Otwórz ustawienia', done: false },
  ];
}

/** Strefa biura wynikająca z rodzaju pracy agenta (kod intent.*). Do czasu przydziału działów w API to najlepsza prawdziwa wskazówka. */
export function zoneOfIntent(type: string | null | undefined): OfficeZone {
  const t = (type ?? '').replace(/^intent\./, '').toLowerCase();
  if (/^(payment|payments|ledger|settlement|service_billing|group|insurance|budget|invoice)/.test(t)) return 'CFO';
  if (/^(campaign|pr\.|sms|bi\.|ir\.|km\.)/.test(t)) return 'CMO';
  if (/^(crm|offer|email|support|hr\.|contract)/.test(t)) return 'CRO';
  return 'COO';
}

export interface OfficeAgent { id: string; zone: OfficeZone; pending: number; decided: number; status: AgentStatus }

/** Przydział agentów do stref: dominująca strefa ich pozycji w skrzynce, bez pozycji = COO (hol operacyjny). */
export function officeAgents(d: DashboardDto | undefined): OfficeAgent[] {
  if (!d) return [];
  return d.agents.map((a) => {
    const counts = new Map<OfficeZone, number>();
    for (const w of d.waiting.items) if (w.agent_id === a.id) counts.set(zoneOfIntent(w.type), (counts.get(zoneOfIntent(w.type)) ?? 0) + 1);
    let zone: OfficeZone = 'COO';
    let best = 0;
    for (const z of ['CMO', 'CRO', 'CFO', 'COO'] as const) if ((counts.get(z) ?? 0) > best) { best = counts.get(z) ?? 0; zone = z; }
    return { id: a.id, zone, pending: a.pending, decided: a.decided, status: a.pending > 0 ? 'waiting' : 'active' };
  });
}

export const ZONE_ROLE: Record<OfficeZone, { m: string; f: string; area: string }> = {
  CMO: { m: 'Agent marketingu', f: 'Agentka marketingu', area: 'Kampanie i komunikacja' },
  CRO: { m: 'Agent sprzedaży', f: 'Agentka sprzedaży', area: 'Klienci i oferty' },
  COO: { m: 'Agent operacji', f: 'Agentka operacji', area: 'Zadania i procesy' },
  CFO: { m: 'Agent finansowy', f: 'Agentka finansowa', area: 'Płatności i księgowość' },
};

/** Względny czas po polsku ("5 min temu", "2 godz. temu", "wczoraj"). */
export function timeAgo(iso: string, now: Date = new SystemClock().now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return 'przed chwilą';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min temu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} godz. temu`;
  const d = Math.round(h / 24);
  return d === 1 ? 'wczoraj' : `${d} dni temu`;
}
