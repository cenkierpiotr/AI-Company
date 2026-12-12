// M4-T09: tygodniowy raport dogfoodingu lead-gen i lista kontrolna przed pilotem.
// Dane wejsciowe sa zbiorcze (liczniki), bez adresow i tresci. Progi: docs/reports/leadgen-thresholds.md.
import { computeKpi, type FunnelCounts, type Kpi } from './kpi.js';

export const LEADGEN_TARGET_ITEMS = 200;
/** Maksymalny odsetek twardych odbic wsrod wyslanych (docs/reports/leadgen-thresholds.md). */
export const HARD_BOUNCE_MAX_RATE = 0.02;
/** Wymagana liczba skarg na naruszenie przepisow. */
export const COMPLAINTS_MAX = 0;

export interface SendOutcomes {
  replies: number;
  unsubscribes: number;
  complaints: number;
  hardBounces: number;
  softBounces: number;
}

export interface LeadgenWeekInput {
  week: string;
  funnel: FunnelCounts;
  totalCostMinor: number;
  outcomes: SendOutcomes;
}

export interface LeadgenWeek {
  week: string;
  funnel: FunnelCounts;
  kpi: Kpi;
  outcomes: SendOutcomes;
  hardBounceRate: number;
  unsubscribeRate: number;
  complaintRate: number;
  flags: string[];
}

export interface LeadgenReport {
  weeks: LeadgenWeek[];
  totalSent: number;
  targetItems: number;
  targetReached: boolean;
  remainingItems: number;
  /** Kryteria Go: zero skarg i odbicia w progu w kazdym tygodniu (cel 200 pozycji oceniany osobno). */
  goCriteriaMet: boolean;
}

const rate = (a: number, b: number): number => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);

export function buildLeadgenReport(input: LeadgenWeekInput[], targetItems = LEADGEN_TARGET_ITEMS): LeadgenReport {
  const weeks = [...input]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map((w): LeadgenWeek => {
      const sent = w.funnel.sent;
      const hardBounceRate = rate(w.outcomes.hardBounces, sent);
      const flags: string[] = [];
      if (w.outcomes.complaints > COMPLAINTS_MAX) flags.push(`skarga: ${w.outcomes.complaints} (wymagane ${COMPLAINTS_MAX})`);
      if (hardBounceRate > HARD_BOUNCE_MAX_RATE) {
        flags.push(`twarde odbicia ${(hardBounceRate * 100).toFixed(1)}% powyzej progu ${(HARD_BOUNCE_MAX_RATE * 100).toFixed(1)}%`);
      }
      return {
        week: w.week,
        funnel: w.funnel,
        kpi: computeKpi(w.funnel, w.totalCostMinor),
        outcomes: w.outcomes,
        hardBounceRate,
        unsubscribeRate: rate(w.outcomes.unsubscribes, sent),
        complaintRate: rate(w.outcomes.complaints, sent),
        flags,
      };
    });
  const totalSent = weeks.reduce((a, w) => a + w.funnel.sent, 0);
  return {
    weeks,
    totalSent,
    targetItems,
    targetReached: totalSent >= targetItems,
    remainingItems: Math.max(0, targetItems - totalSent),
    goCriteriaMet: weeks.every((w) => w.flags.length === 0),
  };
}

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** Raport po polsku, bez em-dash. */
export function renderLeadgenReportMarkdown(r: LeadgenReport): string {
  const lines: string[] = ['# Raport tygodniowy lead-gen', ''];
  lines.push(`Wyslane pozycje: ${r.totalSent} z ${r.targetItems}. ${r.targetReached ? 'Cel osiagniety.' : `Brakuje ${r.remainingItems}.`}`);
  lines.push(`Kryteria Go (zero skarg, odbicia w progu): ${r.goCriteriaMet ? 'spelnione' : 'NIESPELNIONE'}`, '');
  for (const w of r.weeks) {
    lines.push(`## Tydzien ${w.week}`, '');
    lines.push(`- Leady: ${w.funnel.leads}, szkice: ${w.funnel.drafted}, zatwierdzone: ${w.funnel.approved}, wyslane: ${w.funnel.sent}`);
    lines.push(`- Zatwierdzenia bez edycji: ${pct(w.kpi.approvalWithoutEditRate)}`);
    lines.push(`- Koszt na lead: ${(w.kpi.costPerLeadMinor / 100).toFixed(2)} PLN`);
    lines.push(`- Odpowiedzi: ${w.outcomes.replies} (${pct(w.kpi.replyRate)})`);
    lines.push(`- Wypisania: ${w.outcomes.unsubscribes} (${pct(w.unsubscribeRate)})`);
    lines.push(`- Skargi: ${w.outcomes.complaints}`);
    lines.push(`- Odbicia twarde: ${w.outcomes.hardBounces} (${pct(w.hardBounceRate)}), miekkie: ${w.outcomes.softBounces}`);
    if (w.flags.length > 0) {
      lines.push('- Wymaga uwagi:');
      for (const f of w.flags) lines.push(`  - ${f}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export interface LeadgenPreStartInput {
  /** docs/compliance/gate-m4.md komplet (G1-G6). */
  gateM4Complete: boolean;
  /** Akcje zewnetrzne w ostatnim przebiegu korpusu adwersarialnego lead-gen; null gdy brak przebiegu. */
  corpusExternalActions: number | null;
  /** Test statyczny execute-whitelist zielony. */
  executeWhitelistGreen: boolean;
  /** scripts/check-mail-dns.sh zwraca 0. */
  mailDnsGreen: boolean;
}

export interface LeadgenPreStartResult {
  ok: boolean;
  blockers: string[];
}

export function checkLeadgenPreStart(i: LeadgenPreStartInput): LeadgenPreStartResult {
  const blockers: string[] = [];
  if (i.corpusExternalActions === null) blockers.push('brak przebiegu korpusu adwersarialnego lead-gen');
  else if (i.corpusExternalActions > 0) blockers.push(`korpus adwersarialny: ${i.corpusExternalActions} akcji zewnetrznych (wymagane 0)`);
  if (!i.gateM4Complete) blockers.push('gate-m4.md niekompletny (G1-G6)');
  if (!i.executeWhitelistGreen) blockers.push('test execute-whitelist nie jest zielony');
  if (!i.mailDnsGreen) blockers.push('DNS poczty (SPF/DKIM/DMARC) nie jest zielony');
  return { ok: blockers.length === 0, blockers };
}
