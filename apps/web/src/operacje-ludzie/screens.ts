import type { Role } from '@acos/contracts';

// Rejestr ekranów modułów OPERACJE, LUDZIE, PROJEKTY. Endpointy odpowiadają trasom GET w apps/core/src/<modul>/routes.ts;
// endpoint: null oznacza, że core udostępnia dla modułu na razie tylko zapisy (POST) lub odczyt po parametrze,
// więc ekran pokazuje opis zamiast zmyślać dane.

export interface ScreenSection {
  title: string;
  /** Ścieżka względem /api/v1 albo null, gdy API nie ma listy. */
  endpoint: string | null;
  listKey: string;
  emptyText: string;
}

export interface ScreenDef {
  slug: string;
  path: string;
  navLabel: string;
  title: string;
  description: string;
  minRole: Role;
  sections: readonly ScreenSection[];
}

const NO_LIST = (what: string): ScreenSection => ({
  title: 'Dane modułu',
  endpoint: null,
  listKey: 'items',
  emptyText: `Na razie możesz tu zlecić agentowi: ${what}. Każda taka sprawa trafia jako szkic do Skrzynki decyzji i czeka na Twoją zgodę. Podgląd listy pojawi się w kolejnej wersji.`,
});

export const SCREENS: readonly ScreenDef[] = [
  {
    slug: 'hr',
    path: '/hr',
    navLabel: 'Kadry (HR)',
    title: 'Kadry (HR)',
    description: 'Rekrutacja, wdrożenie i urlopy. Dane osobowe są tylko w skarbcu PII, ekran operuje na identyfikatorach.',
    minRole: 'approver',
    sections: [NO_LIST('stanowiska, kandydaci, rozmowy, oferty, urlopy')],
  },
  {
    slug: 'ai-hr',
    path: '/ai-hr',
    navLabel: 'AI HR (persony)',
    title: 'AI HR: persony i szkice ról',
    description: 'Katalog person pracowników AI i szkice ról z wywiadów. Zatrudnienie agenta zawsze wymaga zatwierdzenia przez człowieka.',
    minRole: 'viewer',
    sections: [
      { title: 'Persony', endpoint: 'ai-hr/personas?limit=24', listKey: 'personas', emptyText: 'Katalog person jest pusty.' },
      { title: 'Szkice ról', endpoint: 'ai-hr/role-drafts', listKey: 'drafts', emptyText: 'Brak szkiców ról. Szkic powstaje po wywiadzie SIPOC z kierownikiem działu.' },
    ],
  },
  {
    slug: 'logistics',
    path: '/logistics',
    navLabel: 'Logistyka',
    title: 'Logistyka',
    description: 'Stany magazynowe, rezerwacje, przesyłki i zwroty.',
    minRole: 'approver',
    sections: [NO_LIST('rezerwacje, przesyłki, zwroty; odczyt tylko po SKU lub id przesyłki')],
  },
  {
    slug: 'production',
    path: '/production',
    navLabel: 'Produkcja',
    title: 'Produkcja',
    description: 'Struktury wyrobów (BOM), zlecenia, harmonogram i rozliczenie zleceń.',
    minRole: 'approver',
    sections: [NO_LIST('BOM, zlecenia, harmonogram')],
  },
  {
    slug: 'maintenance',
    path: '/maintenance',
    navLabel: 'Utrzymanie ruchu',
    title: 'Utrzymanie ruchu',
    description: 'Aktywa, plany przeglądów i zlecenia serwisowe.',
    minRole: 'approver',
    sections: [NO_LIST('aktywa, plany przeglądów, zlecenia')],
  },
  {
    slug: 'facilities',
    path: '/facilities',
    navLabel: 'Obiekty (facility)',
    title: 'Obiekty i najem',
    description: 'Zgłoszenia dotyczące obiektów oraz umowy najmu. Podpis najmu wymaga decyzji człowieka.',
    minRole: 'approver',
    sections: [
      { title: 'Zgłoszenia', endpoint: 'facilities/requests', listKey: 'requests', emptyText: 'Brak zgłoszeń dotyczących obiektów.' },
      { title: 'Umowy najmu', endpoint: 'facilities/leases', listKey: 'leases', emptyText: 'Brak umów najmu.' },
      { title: 'Umowy wygasające', endpoint: 'facilities/leases/expiring', listKey: 'leases', emptyText: 'Żadna umowa nie wygasa w najbliższym czasie.' },
    ],
  },
  {
    slug: 'safety',
    path: '/safety',
    navLabel: 'Bezpieczeństwo (safety)',
    title: 'Bezpieczeństwo systemu',
    description: 'Kill switch i bezpieczniki agentów. Zmiana stanu to operacja administratora.',
    minRole: 'admin',
    sections: [NO_LIST('kill switch: włączenie i wyłączenie')],
  },
  {
    slug: 'support',
    path: '/support',
    navLabel: 'Wsparcie klienta',
    title: 'Wsparcie klienta',
    description: 'Zgłoszenia klientów z priorytetem i terminem SLA. Wyjątki od zasad wymagają decyzji człowieka.',
    minRole: 'approver',
    sections: [{ title: 'Zgłoszenia', endpoint: 'support/tickets?limit=50', listKey: 'items', emptyText: 'Brak zgłoszeń klientów.' }],
  },
  {
    slug: 'projects',
    path: '/projects',
    navLabel: 'Projekty',
    title: 'Projekty',
    description: 'Katalog projektów, cykl życia i bramki. Karta projektu i bramki wymagają zatwierdzenia przez człowieka.',
    minRole: 'viewer',
    sections: [{ title: 'Katalog projektów', endpoint: 'projects/catalog?limit=100', listKey: 'projects', emptyText: 'Brak projektów. Nowy projekt powstaje jako szkic z kartą do zatwierdzenia.' }],
  },
  {
    slug: 'pmo',
    path: '/pmo',
    navLabel: 'PMO',
    title: 'PMO',
    description: 'Ryzyka, interesariusze, plan komunikacji, zmiany, retrospektywy i lekcje.',
    minRole: 'approver',
    sections: [NO_LIST('ryzyka, interesariusze, zmiany, retrospektywy')],
  },
  {
    slug: 'agile',
    path: '/agile',
    navLabel: 'Agile',
    title: 'Agile',
    description: 'Backlog, sprinty, prędkość i burndown.',
    minRole: 'approver',
    sections: [NO_LIST('backlog, sprinty; wskaźniki tylko po id sprintu')],
  },
  {
    slug: 'lean-sixsigma',
    path: '/lean-sixsigma',
    navLabel: 'Lean Six Sigma',
    title: 'Lean Six Sigma',
    description: 'Projekty DMAIC, metryki, Pareto i bramki.',
    minRole: 'approver',
    sections: [NO_LIST('projekty, metryki; raport tylko po id projektu')],
  },
  {
    slug: 'change-mgmt',
    path: '/change-mgmt',
    navLabel: 'Zarządzanie zmianą',
    title: 'Zarządzanie zmianą',
    description: 'Inicjatywy zmian, ocena wpływu, komunikacja i adopcja.',
    minRole: 'approver',
    sections: [{ title: 'Inicjatywy', endpoint: 'change-mgmt/initiatives', listKey: 'initiatives', emptyText: 'Brak inicjatyw zmian.' }],
  },
  {
    slug: 'r-and-d',
    path: '/r-and-d',
    navLabel: 'Badania i rozwój',
    title: 'Badania i rozwój',
    description: 'Projekty B+R i zgłoszenia patentowe. Złożenie zgłoszenia wymaga decyzji człowieka.',
    minRole: 'approver',
    sections: [
      { title: 'Projekty B+R', endpoint: 'rnd/projects', listKey: 'projects', emptyText: 'Brak projektów B+R.' },
      { title: 'Zgłoszenia patentowe', endpoint: 'rnd/filings', listKey: 'filings', emptyText: 'Brak zgłoszeń patentowych.' },
    ],
  },
  {
    slug: 'industry',
    path: '/industry',
    navLabel: 'Pakiety branżowe',
    title: 'Pakiety branżowe',
    description: 'Gotowe pakiety działów, procesów i zgodności dla branży. Zastosowanie pakietu to osobna decyzja administratora.',
    minRole: 'viewer',
    sections: [{ title: 'Dostępne pakiety', endpoint: 'industry/packs', listKey: 'packs', emptyText: 'Brak dostępnych pakietów branżowych.' }],
  },
  {
    slug: 'knowledge-mgmt',
    path: '/knowledge-mgmt',
    navLabel: 'Zarządzanie wiedzą',
    title: 'Zarządzanie wiedzą',
    description: 'Artykuły bazy wiedzy, ich terminy przeglądu i pytania pracowników. Publikacja wymaga decyzji człowieka.',
    minRole: 'viewer',
    sections: [
      { title: 'Artykuły', endpoint: 'km/articles', listKey: 'articles', emptyText: 'Brak artykułów w bazie wiedzy.' },
      { title: 'Artykuły do przeglądu', endpoint: 'km/articles/stale', listKey: 'articles', emptyText: 'Żaden artykuł nie wymaga przeglądu.' },
      { title: 'Pytania', endpoint: 'km/questions', listKey: 'questions', emptyText: 'Brak pytań.' },
    ],
  },
  {
    slug: 'internal-comm',
    path: '/internal-comm',
    navLabel: 'Komunikacja wewnętrzna',
    title: 'Komunikacja wewnętrzna',
    description: 'Wątki i routing komunikacji wewnętrznej między ludźmi i agentami.',
    minRole: 'approver',
    sections: [NO_LIST('moduł działa jako usługa wewnętrzna bez tras HTTP')],
  },
  {
    slug: 'time',
    path: '/time',
    navLabel: 'Czas i strefy',
    title: 'Czas i strefy czasowe',
    description: 'Zegar systemowy, strefy czasowe i liczniki. Moduł jest biblioteką wewnętrzną.',
    minRole: 'viewer',
    sections: [NO_LIST('moduł jest biblioteką bez tras HTTP')],
  },
  {
    slug: 'templates',
    path: '/templates',
    navLabel: 'Szablony',
    title: 'Szablony',
    description: 'Szablony dokumentów i etykiety treści AI.',
    minRole: 'viewer',
    sections: [NO_LIST('moduł nie ma jeszcze tras HTTP')],
  },
  {
    slug: 'procedures',
    path: '/procedures',
    navLabel: 'Procedury (SOP)',
    title: 'Procedury (SOP)',
    description: 'Procedury, macierze RACI i propozycje ulepszeń z sygnałów korekt. Zmiana procedury wymaga decyzji człowieka.',
    minRole: 'viewer',
    sections: [NO_LIST('moduł nie ma jeszcze tras HTTP')],
  },
  {
    slug: 'webhooks',
    path: '/admin/webhooks',
    navLabel: 'Webhooki',
    title: 'Webhooki (administracja)',
    description: 'Subskrypcje i dostawy zdarzeń do systemów zewnętrznych. Dostęp tylko dla administratora; aktywacja subskrypcji wymaga decyzji człowieka.',
    minRole: 'admin',
    sections: [
      { title: 'Subskrypcje', endpoint: 'webhooks/subscriptions', listKey: 'subscriptions', emptyText: 'Brak subskrypcji webhooków.' },
      { title: 'Dostawy', endpoint: 'webhooks/deliveries', listKey: 'deliveries', emptyText: 'Brak dostaw. W trybie szkicu dostawy czekają na zwolnienie przez człowieka.' },
    ],
  },
  {
    slug: 'control-plane',
    path: '/control-plane',
    navLabel: 'Płaszczyzna sterowania',
    title: 'Płaszczyzna sterowania',
    description: 'Szkice agentów i procesów oraz zadania. Szkice z MCP i wnioski o aktywację czekają na decyzję człowieka.',
    minRole: 'approver',
    sections: [{ title: 'Zadania', endpoint: 'tasks?limit=50', listKey: 'items', emptyText: 'Brak zadań w kolejce.' }],
  },
];

export function screenBySlug(slug: string): ScreenDef {
  const s = SCREENS.find((x) => x.slug === slug);
  if (!s) throw new Error(`Nieznany ekran: ${slug}`);
  return s;
}
