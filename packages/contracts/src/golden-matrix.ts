import { DEPARTMENTS, type Department, type GoldenRule, type GoldenRulesCatalog, type GoldenRuleTrigger } from './golden-rules.js';

// OIC-T12: generator macierzy dział x kanał x reguła (dokument docs/reports/golden-rules-matrix.md).
// Kanały bazowe wynikają z wyzwalacza reguły (intencje wg domeny typu, harmonogram i zdarzenia). Gdy podano rejestr
// kanałów (ChannelRegistry z apps/core, przez strukturalny interfejs), jego rodzaje kanałów stają się kolejnymi
// kolumnami, a intencja z domeną równą rodzajowi kanału z rejestru trafia do tej kolumny.

export const MATRIX_CHANNELS = ['email', 'platnosci', 'zadania', 'harmonogram', 'zdarzenia'] as const;
export type MatrixChannel = string;

// Minimalny kształt rejestru kanałów (ChannelRegistry.list()); contracts nie importuje z apps/core.
export interface MatrixChannelSource {
  list(): ReadonlyArray<{ code: string; kind: string }>;
}

// Kolumny macierzy: bazowe + rodzaje kanałów z rejestru (unikalne, alfabetycznie, bez już obecnych).
export function matrixChannels(source?: MatrixChannelSource): readonly string[] {
  const base: string[] = [...MATRIX_CHANNELS];
  if (!source) return base;
  const kinds = [...new Set(source.list().map((c) => c.kind))].filter((k) => !base.includes(k)).sort();
  return [...base, ...kinds];
}

export function channelOfTrigger(t: GoldenRuleTrigger, source?: MatrixChannelSource): MatrixChannel {
  if (t.kind === 'schedule') return 'harmonogram';
  if (t.kind === 'event') return 'zdarzenia';
  // Domena to drugi segment typu intencji (intent.<domena>.<akcja>).
  const domain = t.value.split('.')[1] ?? '';
  if (domain === 'email') return 'email';
  if (domain === 'payment') return 'platnosci';
  if (source && source.list().some((c) => c.kind === domain)) return domain;
  return 'zadania';
}

export interface MatrixCell {
  department: Department;
  channel: MatrixChannel;
  rules: string[];
}

export function buildGoldenMatrix(catalog: GoldenRulesCatalog, source?: MatrixChannelSource): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const department of DEPARTMENTS) {
    for (const channel of matrixChannels(source)) {
      const rules = catalog.rules
        .filter((r) => r.department === department && channelOfTrigger(r.trigger, source) === channel)
        .map((r) => r.id)
        .sort();
      cells.push({ department, channel, rules });
    }
  }
  return cells;
}

const esc = (s: string): string => s.replace(/\|/g, '\\|');

// Deterministyczny Markdown (bez dat generowania), by test mógł porównać go z plikiem w repo.
export function renderGoldenMatrixMarkdown(catalog: GoldenRulesCatalog, source?: MatrixChannelSource): string {
  const channels = matrixChannels(source);
  const cells = buildGoldenMatrix(catalog, source);
  const lines: string[] = [];
  lines.push('# Macierz złotych reguł: dział x kanał x reguła', '');
  lines.push('Plik generowany (`pnpm golden:matrix`), nie edytować ręcznie. Źródło: katalog reguł w `packages/contracts` (OIC-T11), kolumny kanałów z rejestru kanałów (OIC-T08).');
  lines.push(`Wersja katalogu: ${catalog.catalogVersion}. Reguł: ${catalog.rules.length}. Egzekwowane w runtime są wyłącznie reguły o statusie approved z wyzwalaczem intent.`, '');
  lines.push('## Macierz', '');
  lines.push(`| Dział | ${channels.join(' | ')} |`);
  lines.push(`| --- | ${channels.map(() => '---').join(' | ')} |`);
  for (const department of DEPARTMENTS) {
    const row = channels.map((channel) => {
      const c = cells.find((x) => x.department === department && x.channel === channel);
      return c && c.rules.length > 0 ? c.rules.join(', ') : '-';
    });
    lines.push(`| ${department} | ${row.join(' | ')} |`);
  }
  lines.push('', '## Reguły', '');
  lines.push('| Id | Dział | Kanał | Wyzwalacz | Waga | Pułap autonomii | Status | Właściciel | Przegląd do |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const sorted: GoldenRule[] = [...catalog.rules].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const r of sorted) {
    lines.push(
      `| ${r.id} | ${r.department} | ${channelOfTrigger(r.trigger, source)} | ${esc(`${r.trigger.kind}:${r.trigger.value}`)} | ${r.severity} | L${r.maxAutonomy} | ${r.status} | ${r.owner} | ${r.reviewDueAt} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
