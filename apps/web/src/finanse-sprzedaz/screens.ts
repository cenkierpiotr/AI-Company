// Definicje ekranów modułów Finanse i Sprzedaż (W5a). Wyłącznie odczyt z istniejących tras core (apps/core/src/<modul>/routes.ts).
// Trasy POST oznaczone jako odczyt (read-only obliczenia: bilans próbny, ranking, podgląd rozliczenia) nie zmieniają stanu.

export interface FieldDef {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date';
  placeholder?: string;
  /** path = podstawiane w ścieżce (:name), query = parametr zapytania, body = pole ciała (POST odczytowy). */
  in: 'path' | 'query' | 'body';
}

export interface QueryDef {
  id: string;
  title: string;
  method: 'GET' | 'POST';
  path: string;
  fields: FieldDef[];
  /** Tekst stanu pustego: co to jest i skąd się biorą dane. */
  empty: string;
  /** true = zapytanie uruchamiane od razu (bez parametrów). */
  auto?: boolean;
}

export interface ScreenDef {
  slug: string;
  group: 'Finanse' | 'Sprzedaż';
  title: string;
  description: string;
  queries: QueryDef[];
  /** Gdy moduł nie ma jeszcze tras HTTP do odczytu. */
  noApiNote?: string;
}

export const SCREENS: readonly ScreenDef[] = [
  {
    slug: 'finanse/ksiega',
    group: 'Finanse',
    title: 'Księga główna',
    description: 'Księga główna: bilans próbny okresu. Zapisy księgowe powstają jako drafty i wymagają zatwierdzenia człowieka.',
    queries: [
      {
        id: 'trial',
        title: 'Bilans próbny',
        method: 'POST',
        path: '/api/v1/ledger/trial',
        fields: [{ name: 'period', label: 'Okres (RRRR-MM)', placeholder: '2026-12', in: 'body' }],
        empty: 'Brak zapisów w wybranym okresie. Konta i zapisy pojawią się po dodaniu ich przez księgowego lub agenta (jako drafty).',
      },
    ],
  },
  {
    slug: 'finanse/budzet',
    group: 'Finanse',
    title: 'Budżetowanie i controlling',
    description: 'Raport controllingowy roku oraz odchylenia budżetu od wykonania.',
    queries: [
      {
        id: 'report',
        title: 'Raport controllingowy',
        method: 'GET',
        path: '/api/v1/budgeting/report',
        fields: [{ name: 'fiscalYear', label: 'Rok obrotowy', type: 'number', placeholder: '2026', in: 'query' }],
        empty: 'Brak budżetów dla tego roku. Budżety tworzone są per centrum kosztów i wymagają zatwierdzenia.',
      },
      {
        id: 'variance',
        title: 'Odchylenia budżetu',
        method: 'GET',
        path: '/api/v1/budgeting/variance',
        fields: [{ name: 'budgetId', label: 'Identyfikator budżetu', in: 'query' }],
        empty: 'Brak danych o odchyleniach dla tego budżetu. Pojawią się po synchronizacji wykonania z księgą.',
      },
    ],
  },
  {
    slug: 'finanse/place',
    group: 'Finanse',
    title: 'Płace',
    description: 'Projekt przelewów wynagrodzeń z naliczenia. Wypłata wymaga zatwierdzenia człowieka; dane osobowe są minimalizowane.',
    queries: [
      {
        id: 'payout',
        title: 'Projekt wypłat',
        method: 'GET',
        path: '/api/v1/payroll/runs/payout-draft',
        fields: [{ name: 'runId', label: 'Identyfikator naliczenia', in: 'query' }],
        empty: 'Brak projektu wypłat dla tego naliczenia. Naliczenie musi być przygotowane i zatwierdzone.',
      },
    ],
  },
  {
    slug: 'finanse/p2p',
    group: 'Finanse',
    title: 'Zakupy do płatności (P2P)',
    description: 'Import z ERP (przebiegi i kwarantanna rekordów) oraz eksport do KSeF. Płatności zawsze jako szkic do zatwierdzenia.',
    queries: [
      { id: 'erp-runs', title: 'Przebiegi importu z ERP', method: 'GET', path: '/api/v1/p2p/erp-import/runs', fields: [], auto: true, empty: 'Brak przebiegów importu. Import uruchamia się w oknie dziennym lub ręcznie (admin).' },
      { id: 'erp-quarantine', title: 'Kwarantanna rekordów ERP', method: 'GET', path: '/api/v1/p2p/erp-import/quarantine', fields: [], auto: true, empty: 'Kwarantanna jest pusta: żaden rekord ERP nie czeka na decyzję.' },
      { id: 'ksef-runs', title: 'Przebiegi eksportu do KSeF', method: 'GET', path: '/api/v1/p2p/ksef-export/runs', fields: [], auto: true, empty: 'Brak przebiegów eksportu do KSeF.' },
    ],
  },
  {
    slug: 'finanse/zakupy',
    group: 'Finanse',
    title: 'Zaopatrzenie',
    description: 'Ranking dostawców z ocen terminowości i jakości. Zamówienia i umowy tylko po zatwierdzeniu człowieka.',
    queries: [
      { id: 'ranking', title: 'Ranking dostawców', method: 'POST', path: '/api/v1/procurement/ranking', fields: [], auto: true, empty: 'Brak ocen dostawców. Oceny zapisywane są okresowo (terminowość, jakość).' },
    ],
  },
  {
    slug: 'sprzedaz/faktury',
    group: 'Sprzedaż',
    title: 'Faktury sprzedaży',
    description: 'Podgląd faktury po identyfikatorze. Faktury powstają jako drafty; wysyłka do KSeF dopiero po zatwierdzeniu.',
    queries: [
      {
        id: 'invoice',
        title: 'Faktura',
        method: 'GET',
        path: '/api/v1/sales-invoicing/invoices/:id',
        fields: [{ name: 'id', label: 'Identyfikator faktury', in: 'path' }],
        empty: 'Nie znaleziono faktury o podanym identyfikatorze.',
      },
    ],
  },
  {
    slug: 'sprzedaz/rozliczenia-uslug',
    group: 'Sprzedaż',
    title: 'Rozliczanie usług',
    description: 'Podgląd rozliczenia godzin klienta za okres według cennika stawek. Szkic faktury wymaga zatwierdzenia.',
    queries: [
      {
        id: 'settlement',
        title: 'Podgląd rozliczenia',
        method: 'POST',
        path: '/api/v1/service-billing/settlement/preview',
        fields: [
          { name: 'clientRef', label: 'Klient', in: 'body' },
          { name: 'periodFrom', label: 'Od', type: 'date', in: 'body' },
          { name: 'periodTo', label: 'Do', type: 'date', in: 'body' },
        ],
        empty: 'Brak zatwierdzonych godzin w tym okresie dla wskazanego klienta.',
      },
    ],
  },
  {
    slug: 'sprzedaz/windykacja',
    group: 'Sprzedaż',
    title: 'Windykacja',
    description: 'Należności przeterminowane na wskazany dzień. Monity i ugody są szkicami do zatwierdzenia.',
    queries: [
      {
        id: 'overdue',
        title: 'Należności przeterminowane',
        method: 'GET',
        path: '/api/v1/collections/overdue',
        fields: [{ name: 'asOf', label: 'Na dzień', type: 'date', in: 'query' }],
        empty: 'Brak należności przeterminowanych na wskazany dzień.',
      },
    ],
  },
  {
    slug: 'sprzedaz/crm',
    group: 'Sprzedaż',
    title: 'CRM',
    description: 'Kontakty ze zgodą na wskazany cel kontaktu (RODO). Oferty to szkice do zatwierdzenia.',
    queries: [
      {
        id: 'contacts',
        title: 'Kontakty ze zgodą',
        method: 'GET',
        path: '/api/v1/crm/contacts',
        fields: [{ name: 'consent', label: 'Cel zgody (marketing lub sales)', placeholder: 'sales', in: 'query' }],
        empty: 'Brak kontaktów z ważną zgodą na ten cel.',
      },
    ],
  },
  {
    slug: 'sprzedaz/marketing',
    group: 'Sprzedaż',
    title: 'Marketing',
    description: 'Metryki kampanii. Wysyłka kampanii wymaga zgodności i zatwierdzenia człowieka.',
    queries: [
      {
        id: 'metrics',
        title: 'Metryki kampanii',
        method: 'GET',
        path: '/api/v1/marketing/campaigns/:id/metrics',
        fields: [{ name: 'id', label: 'Identyfikator kampanii', in: 'path' }],
        empty: 'Brak metryk: kampania nie została jeszcze wysłana.',
      },
    ],
  },
  {
    slug: 'sprzedaz/leadgen',
    group: 'Sprzedaż',
    title: 'Pozyskiwanie leadów',
    description: 'Źródła i leady z weryfikacją treści kontaktu. Moduł działa jako biblioteka rdzenia.',
    queries: [],
    noApiNote: 'Moduł nie udostępnia jeszcze tras HTTP do odczytu leadów. Ekran pokaże dane, gdy trasy zostaną dodane w core.',
  },
];

export function screenBySlug(slug: string): ScreenDef {
  const s = SCREENS.find((x) => x.slug === slug);
  if (!s) throw new Error(`Nieznany ekran: ${slug}`);
  return s;
}

// Buduje żądanie HTTP z definicji i wartości pól; puste pola pomijane (walidację robi API).
export function buildRequest(q: QueryDef, values: Record<string, string>): { path: string; init?: { method: string; body: unknown } } {
  let path = q.path;
  const query = new URLSearchParams();
  const body: Record<string, unknown> = {};
  for (const f of q.fields) {
    const v = (values[f.name] ?? '').trim();
    if (f.in === 'path') path = path.replace(`:${f.name}`, encodeURIComponent(v));
    else if (v !== '') {
      if (f.in === 'query') query.set(f.name, v);
      else body[f.name] = f.type === 'number' ? Number(v) : v;
    }
  }
  const qs = query.toString();
  if (qs) path += `?${qs}`;
  return q.method === 'POST' ? { path, init: { method: 'POST', body } } : { path };
}

export function missingPathFields(q: QueryDef, values: Record<string, string>): string[] {
  return q.fields.filter((f) => f.in === 'path' && !(values[f.name] ?? '').trim()).map((f) => f.label);
}
