// M3-T14: tygodniowy raport P2P. Uzycie: node scripts/report-p2p-weekly.ts dane.json > raport.md
// Wejscie JSON: { items: [{..., approvedAt: ISO}], transitionsByWeek, correctionsByWeek }. Wymaga `pnpm build`.
import { readFileSync } from 'node:fs';
import { buildP2pReport, renderP2pReportMarkdown, type ApprovedItem } from '../apps/core/dist/metrics/weekly-report.js';

const path = process.argv[2];
if (!path) {
  process.stderr.write('Podaj sciezke do pliku JSON z danymi.\n');
  process.exit(2);
}
const raw = JSON.parse(readFileSync(path, 'utf8')) as {
  items: Array<Omit<ApprovedItem, 'approvedAt'> & { approvedAt: string }>;
  transitionsByWeek?: Record<string, { total: number; failed: number }>;
  correctionsByWeek?: Record<string, Array<{ field: string; count: number }>>;
};
const report = buildP2pReport({
  items: raw.items.map((i) => ({ ...i, approvedAt: new Date(i.approvedAt) })),
  transitionsByWeek: raw.transitionsByWeek ?? {},
  correctionsByWeek: raw.correctionsByWeek ?? {},
});
process.stdout.write(renderP2pReportMarkdown(report) + '\n');
