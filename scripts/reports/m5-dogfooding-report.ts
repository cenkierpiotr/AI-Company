// M5-T08: raport dogfoodingu M5. Uzycie: node scripts/reports/m5-dogfooding-report.ts dane.json > raport.md
// Dane: obiekt M5Input (zbiorcze liczniki). Wymaga `pnpm build`. Kod wyjscia: 0 GO, 1 NO_GO, 3 PENDING.
import { readFileSync } from 'node:fs';
import { buildM5Report, renderM5ReportMarkdown, type M5Input } from '../../apps/core/dist/metrics/m5-report.js';

const path = process.argv[2];
if (!path) {
  process.stderr.write('Podaj sciezke do pliku JSON z danymi.\n');
  process.exit(2);
}
const report = buildM5Report(JSON.parse(readFileSync(path, 'utf8')) as M5Input);
process.stdout.write(renderM5ReportMarkdown(report) + '\n');
process.exit(report.verdict === 'GO' ? 0 : report.verdict === 'NO_GO' ? 1 : 3);
