import type { Role } from '@acos/contracts';
import { SCREENS } from '../operacje-ludzie/screens';

export interface OperacjeNavItem {
  href: string;
  label: string;
  minRole: Role;
}

// Pozycje menu dla modułów OPERACJE, LUDZIE, PROJEKTY (jedno źródło prawdy: rejestr ekranów).
export const NAV_OPERACJE_LUDZIE: readonly OperacjeNavItem[] = SCREENS.map((s) => ({ href: s.path, label: s.navLabel, minRole: s.minRole }));
