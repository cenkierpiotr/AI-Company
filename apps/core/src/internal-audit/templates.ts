import type { AuditReport, Finding, IaAudit, RemediationAction } from './types.js';

/** Wstep szkicu raportu (tekst organizacyjny, bez danych osobowych). */
export const REPORT_INTRO =
  'Raport przedstawia wyniki przeglądu kontroli wewnętrznych w firmie. Celem przeglądu była ocena skuteczności mechanizmów kontrolnych i identyfikacja luk wymagających działań naprawczych. Wyniki wskazują na potrzebę uporządkowania wybranych procesów oraz wzmocnienia nadzoru i dokumentowania wykonywanych kontroli.';

const SEVERITY_PL: Record<Finding['severity'], string> = { low: 'niski', medium: 'średni', high: 'wysoki' };

/** Szkic raportu z audytu: deterministyczny, z ustaleń i działań. Wersję końcową zatwierdza człowiek. */
export function buildReportDraft(audit: IaAudit, findings: Finding[], actions: RemediationAction[]): string {
  const lines: string[] = [`Raport z audytu: ${audit.title}`, `Zakres: ${audit.scope}`, '', REPORT_INTRO, '', `Liczba ustaleń: ${findings.length}.`];
  findings.forEach((f, i) => {
    lines.push('', `${i + 1}. ${f.title} (waga: ${SEVERITY_PL[f.severity]}, stan: ${f.status === 'closed' ? 'zamknięte' : 'otwarte'})`);
    const acts = actions.filter((a) => a.findingId === f.id);
    if (acts.length === 0) lines.push('   Brak działań naprawczych.');
    for (const a of acts) lines.push(`   - ${a.description} (termin: ${a.dueDate}, ${a.status === 'done' ? 'wykonane' : 'w toku'})`);
  });
  return lines.join('\n');
}

export type { AuditReport };
