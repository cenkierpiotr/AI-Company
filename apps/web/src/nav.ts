import type { Role } from '@acos/contracts';
import { FINANSE_SPRZEDAZ_NAV } from './nav/finanse-sprzedaz';
import { ZGODNOSC_ZARZAD_NAV } from './nav/zgodnosc-zarzad';
import { NAV_OPERACJE_LUDZIE } from './nav/operacje-ludzie';

export interface NavItem {
  href: string;
  label: string;
  minRole: Role;
}

// PUNKT ROZSZERZEŃ: kolejne moduły UI (T08, T10, T11, T13, T14, T15) dopisują tu swoją pozycję
// (href, polska etykieta, minimalna rola) i dodają stronę w apps/web/app/<segment>/page.tsx
// z wywołaniem requireSession(minRole). Reszta (menu, filtrowanie po roli) działa sama.
export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/', label: 'Pulpit', minRole: 'viewer' },
  { href: '/biuro', label: 'Biuro firmy', minRole: 'viewer' },
  { href: '/raport', label: 'Raport poranny', minRole: 'viewer' },
  { href: '/onboarding', label: 'Pierwsze kroki', minRole: 'viewer' },
  { href: '/admin/compliance', label: 'Zgodność', minRole: 'admin' },
  { href: '/ustawienia', label: 'Ustawienia', minRole: 'admin' },
  { href: '/tasks', label: 'Zadania', minRole: 'viewer' },
  // /zgloszenie jest celowo publiczne (kanał anonimowy) i nie wymaga sesji.
  { href: '/zgloszenie', label: 'Zgłoszenie nieprawidłowości', minRole: 'viewer' },
  { href: '/ai-literacy', label: 'Szkolenie AI', minRole: 'viewer' },
  { href: '/compliance/whistle', label: 'Zgłoszenia (compliance)', minRole: 'compliance' },
  { href: '/zespoly', label: 'Zespoły', minRole: 'approver' },
  { href: '/ksiazka-adresowa', label: 'Książka adresowa', minRole: 'approver' },
  { href: '/zespoly/zastepstwa', label: 'Zastępstwa', minRole: 'admin' },
  { href: '/dokumenty', label: 'Dokumenty i wiedza', minRole: 'viewer' },
  { href: '/canvas', label: 'Canvas', minRole: 'approver' },
  { href: '/admin/eval', label: 'Korekty i prompty', minRole: 'compliance' },
  { href: '/inbox', label: 'Skrzynka decyzji', minRole: 'approver' },
  { href: '/admin/metryki', label: 'Metryki decyzji', minRole: 'compliance' },
  { href: '/admin/ekonomia', label: 'Ekonomia', minRole: 'compliance' },
  ...FINANSE_SPRZEDAZ_NAV,
  ...ZGODNOSC_ZARZAD_NAV,
  ...NAV_OPERACJE_LUDZIE,
];

const RANK: Record<Role, number> = { viewer: 0, approver: 1, compliance: 2, admin: 3 };

export function visibleNav(role: Role): NavItem[] {
  return NAV_ITEMS.filter((i) => RANK[role] >= RANK[i.minRole]);
}
