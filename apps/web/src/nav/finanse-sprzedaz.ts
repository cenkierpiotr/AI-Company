import type { NavItem } from '../nav';
import { SCREENS } from '../finanse-sprzedaz/screens';

// Pozycje menu dla modułów Finanse i Sprzedaż (W5a); scalane w src/nav.ts jedną linią spread.
export const FINANSE_SPRZEDAZ_NAV: readonly NavItem[] = SCREENS.map((s) => ({
  href: `/${s.slug}`,
  label: `${s.group}: ${s.title}`,
  minRole: 'approver' as const,
}));
