import type { NavItem } from '../nav';

// Ekrany modułów zgodności, ryzyka i zarządu (W5b). Odczyt GET w core wymaga roli innej niż viewer.
export const ZGODNOSC_ZARZAD_NAV: readonly NavItem[] = [
  { href: '/isms', label: "ISMS: bezpieczeństwo informacji", minRole: 'approver' },
  { href: '/qms', label: "QMS: zarządzanie jakością", minRole: 'approver' },
  { href: '/itsm', label: "ITSM: usługi IT", minRole: 'approver' },
  { href: '/bhp-esg', label: "BHP i ESG", minRole: 'approver' },
  { href: '/policies', label: "Polityki firmowe", minRole: 'approver' },
  { href: '/insurance', label: "Ubezpieczenia", minRole: 'approver' },
  { href: '/risk', label: "Rejestr ryzyka", minRole: 'approver' },
  { href: '/internal-audit', label: "Audyt wewnętrzny", minRole: 'approver' },
  { href: '/controls', label: "Kontrole wewnętrzne", minRole: 'approver' },
  { href: '/board', label: "Zarząd i rada", minRole: 'approver' },
  { href: '/strategy', label: "Strategia i OKR", minRole: 'approver' },
  { href: '/investor-relations', label: "Relacje inwestorskie", minRole: 'approver' },
  { href: '/pr-comms', label: "PR i komunikacja", minRole: 'approver' },
  { href: '/legal', label: "Dział prawny", minRole: 'approver' },
  { href: '/authorities', label: "Urzędy i terminy", minRole: 'approver' },
  { href: '/group', label: "Grupa kapitałowa", minRole: 'approver' },
  { href: '/bi', label: "Business Intelligence", minRole: 'approver' },
];
