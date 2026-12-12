// M4-T09: tygodniowy raport lead-gen. Uzycie: node scripts/report-leadgen-weekly.ts dane.json > raport.md
// Wejscie JSON: { weeks: [{ week, funnel, totalCostMinor, outcomes }] } (same liczniki, bez adresow). Wymaga `pnpm build`.
import { readFileSync } from 'node:fs';
import { buildLeadgenReport, renderLeadgenReportMarkdown, type LeadgenWeekInput } from '../apps/core/dist/metrics/leadgen-report.js';

const path = process.argv[2];
if (!path) {
  process.stderr.write('Podaj sciezke do pliku JSON z danymi.\n');
  process.exit(2);
}
const raw = JSON.parse(readFileSync(path, 'utf8')) as { weeks: LeadgenWeekInput[] };
process.stdout.write(renderLeadgenReportMarkdown(buildLeadgenReport(raw.weeks)) + '\n');
