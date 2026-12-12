// Model Pulpitu (W4): kształt odpowiedzi GET /api/v1/dashboard i funkcje czyste do widoku.
export interface DashboardDto {
  generated_at: string;
  kpi: { waiting_count: number; ai_agents: number | null; human_employees: number | null; revenue_minor: number | null };
  waiting: { items: { id: string; agent_id: string | null; type: string; zone: string; created_at: string }[]; by_zone: Record<string, number> };
  agents: { id: string; pending: number; decided: number; photo_ref: string | null }[];
  economics: {
    invoices: number;
    costPerInvoiceMinor: number | null;
    medianSecondsPerDecision: number | null;
    uneditedRate: number | null;
    timeSavedVsBaseline: number | null;
  } | null;
  ai_ceo: { title: string; body: string; sources: string[]; assumptions: string[] } | null;
  morning_report: { date: string; text: string } | null;
}

export interface KpiTile {
  key: 'revenue' | 'humans' | 'agents' | 'waiting';
  label: string;
  value: string;
  note: string;
  empty: boolean;
}

const NONE = 'brak danych';

export function formatMoney(minor: number | null): string {
  if (minor === null) return NONE;
  return `${(minor / 100).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} zł`;
}

export function kpiTiles(d: DashboardDto): KpiTile[] {
  const num = (n: number | null): string => (n === null ? NONE : String(n));
  return [
    { key: 'revenue', label: 'Przychód', value: d.kpi.revenue_minor === null ? 'Podłącz źródło' : formatMoney(d.kpi.revenue_minor), note: d.kpi.revenue_minor === null ? 'Podłącz księgowość, aby zobaczyć przychód.' : 'Z księgi.', empty: d.kpi.revenue_minor === null },
    { key: 'humans', label: 'Pracownicy (ludzie)', value: num(d.kpi.human_employees), note: d.kpi.human_employees === null ? 'Dodaj pracowników w Kadrach, aby zobaczyć liczbę.' : 'Z kadr.', empty: d.kpi.human_employees === null },
    { key: 'agents', label: 'Agenci AI', value: num(d.kpi.ai_agents), note: d.kpi.ai_agents === null ? 'Żaden agent nie złożył jeszcze pozycji do skrzynki.' : 'Agenci z pozycjami w skrzynce.', empty: d.kpi.ai_agents === null },
    { key: 'waiting', label: 'Czeka na Twoją zgodę', value: String(d.kpi.waiting_count), note: d.kpi.waiting_count === 0 ? 'Nic nie czeka.' : 'Pozycje w skrzynce decyzji.', empty: false },
  ];
}

export const ZONE_PL: Record<string, string> = { critical: 'Krytyczne', attention: 'Wymaga uwagi', routine: 'Rutynowe' };

export function shortAgent(id: string): string {
  return `Agent ${id.slice(0, 8)}`;
}

export function economicsLines(e: NonNullable<DashboardDto['economics']>): { label: string; value: string }[] {
  const pct = (v: number | null): string => (v === null ? NONE : `${Math.round(v * 100)}%`);
  return [
    { label: 'Faktury', value: String(e.invoices) },
    { label: 'Koszt na fakturę', value: formatMoney(e.costPerInvoiceMinor) },
    { label: 'Typowy czas na decyzję', value: e.medianSecondsPerDecision === null ? NONE : `${Math.round(e.medianSecondsPerDecision)} s` },
    { label: 'Zatwierdzenia bez edycji', value: pct(e.uneditedRate) },
    { label: 'Oszczędność czasu', value: pct(e.timeSavedVsBaseline) },
  ];
}

// Działy z analizy rolki; do czasu wystawienia API pokazywane jako stan pusty.
export const DEPARTMENTS = ['CMO', 'CRO', 'COO', 'CFO'] as const;
