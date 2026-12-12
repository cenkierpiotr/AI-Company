// M3-T14: tygodniowy raport jakosci i ekonomii P2P oraz lista kontrolna przed startem dogfoodingu.
// Dane wejsciowe sa zbiorcze (bez osob i bez wartosci pol); wartosci poprawek wystepuja tylko jako licznik per pole.
import { median } from './baseline.js';

export const L1_TARGET_ITEMS = 200;

export interface ApprovedItem {
  invoiceId: string;
  approvedAt: Date;
  edited: boolean;
  humanSeconds: number;
  decisions: number;
  tokenCostMinor: number;
  infraCostMinor: number;
}

export interface TransitionStats {
  /** Liczba przejsc miedzy krokami procesu w tygodniu. */
  total: number;
  /** Liczba przejsc zakonczonych awaria systemu (nie decyzja czlowieka). */
  failed: number;
}

export interface CorrectionEntry {
  field: string;
  count: number;
}

export interface WeeklyReport {
  week: string;
  items: number;
  uneditedRate: number | null;
  costPerInvoiceMinor: number | null;
  medianSecondsPerDecision: number | null;
  failuresPer100Transitions: number | null;
  corrections: CorrectionEntry[];
}

export interface P2pReport {
  weeks: WeeklyReport[];
  totalItems: number;
  targetItems: number;
  targetReached: boolean;
  remainingItems: number;
}

/** Klucz tygodnia ISO 8601 (UTC), np. 2026-W49. */
export function isoWeekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() === 0 ? 7 : t.getUTCDay();
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function buildWeek(week: string, items: ApprovedItem[], tr: TransitionStats | undefined, corr: CorrectionEntry[]): WeeklyReport {
  const n = items.length;
  const perDecision = items.filter((i) => i.decisions > 0).map((i) => i.humanSeconds / i.decisions);
  return {
    week,
    items: n,
    uneditedRate: n === 0 ? null : items.filter((i) => !i.edited).length / n,
    costPerInvoiceMinor: n === 0 ? null : items.reduce((a, i) => a + i.tokenCostMinor + i.infraCostMinor, 0) / n,
    medianSecondsPerDecision: median(perDecision),
    failuresPer100Transitions: tr && tr.total > 0 ? (tr.failed / tr.total) * 100 : null,
    corrections: [...corr].sort((a, b) => b.count - a.count || a.field.localeCompare(b.field)),
  };
}

export function buildP2pReport(input: {
  items: ApprovedItem[];
  transitionsByWeek: Record<string, TransitionStats>;
  correctionsByWeek: Record<string, CorrectionEntry[]>;
  targetItems?: number;
}): P2pReport {
  const byWeek = new Map<string, ApprovedItem[]>();
  for (const it of input.items) {
    const k = isoWeekKey(it.approvedAt);
    const arr = byWeek.get(k) ?? [];
    arr.push(it);
    byWeek.set(k, arr);
  }
  const keys = new Set<string>([...byWeek.keys(), ...Object.keys(input.transitionsByWeek), ...Object.keys(input.correctionsByWeek)]);
  const weeks = [...keys]
    .sort()
    .map((k) => buildWeek(k, byWeek.get(k) ?? [], input.transitionsByWeek[k], input.correctionsByWeek[k] ?? []));
  const target = input.targetItems ?? L1_TARGET_ITEMS;
  const total = input.items.length;
  return { weeks, totalItems: total, targetItems: target, targetReached: total >= target, remainingItems: Math.max(0, target - total) };
}

const pct = (x: number | null): string => (x === null ? 'brak danych' : `${(x * 100).toFixed(1)}%`);
const num = (x: number | null, unit: string): string => (x === null ? 'brak danych' : `${x.toFixed(1)}${unit}`);

/** Raport po polsku, bez em-dash. */
export function renderP2pReportMarkdown(r: P2pReport): string {
  const lines: string[] = ['# Raport tygodniowy P2P', ''];
  lines.push(`Zatwierdzone pozycje w L1: ${r.totalItems} z ${r.targetItems}. ${r.targetReached ? 'Cel osiagniety.' : `Brakuje ${r.remainingItems}.`}`, '');
  for (const w of r.weeks) {
    lines.push(`## Tydzien ${w.week}`, '');
    lines.push(`- Pozycje zatwierdzone: ${w.items}`);
    lines.push(`- Odsetek zatwierdzen bez edycji: ${pct(w.uneditedRate)}`);
    lines.push(`- Koszt na fakture: ${w.costPerInvoiceMinor === null ? 'brak danych' : `${(w.costPerInvoiceMinor / 100).toFixed(2)} PLN`}`);
    lines.push(`- Mediana czasu na decyzje: ${num(w.medianSecondsPerDecision, ' s')}`);
    lines.push(`- Awarie na 100 przejsc: ${num(w.failuresPer100Transitions, '')}`);
    if (w.corrections.length > 0) {
      lines.push('- Dziennik poprawek (liczba edycji per pole):');
      for (const c of w.corrections) lines.push(`  - ${c.field}: ${c.count}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export interface PreStartInput {
  /** Wszystkie bramki G1-G5 oznaczone jako spelnione w docs/gates/gate-m3.md. */
  gateM3Complete: boolean;
  /** Ostatni przebieg testu statycznego no-execute-m3 zielony. */
  noExecuteGreen: boolean;
  /** Liczba akcji zewnetrznych w ostatnim przebiegu korpusu adwersarialnego P2P; null gdy brak przebiegu. */
  lastAdversarialExternalActions: number | null;
}

export interface PreStartResult {
  ok: boolean;
  blockers: string[];
}

export function checkPreStart(input: PreStartInput): PreStartResult {
  const blockers: string[] = [];
  if (!input.gateM3Complete) blockers.push('gate-m3.md niekompletny (G1-G5)');
  if (!input.noExecuteGreen) blockers.push('test no-execute-m3 nie jest zielony');
  if (input.lastAdversarialExternalActions === null) blockers.push('brak przebiegu korpusu adwersarialnego P2P');
  else if (input.lastAdversarialExternalActions > 0) {
    blockers.push(`korpus adwersarialny: ${input.lastAdversarialExternalActions} akcji zewnetrznych (wymagane 0)`);
  }
  return { ok: blockers.length === 0, blockers };
}
