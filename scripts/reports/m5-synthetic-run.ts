// M5 N-03: syntetyczny przebieg M5 (K2 z bazy). Uzycie:
//   M5_DATABASE_URL=postgres://... node scripts/reports/m5-synthetic-run.ts [--json wyjscie.json] [--log docs/dogfood/m5-log.md] [--k5-approved] > raport.md
// Wymaga `pnpm build` i psql. Raport oznaczony SYNTETYCZNY. Kod wyjscia: 0 GO, 1 NO_GO, 3 PENDING.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { SystemClock } from '@acos/contracts';
import { runSyntheticM5 } from '../../apps/core/dist/metrics/m5-synthetic.js';

const run = promisify(execFile);
const url = process.env.M5_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) {
  process.stderr.write('Ustaw M5_DATABASE_URL lub DATABASE_URL.\n');
  process.exit(2);
}
const args = process.argv.slice(2);
const jsonIdx = args.indexOf('--json');
const jsonPath = jsonIdx >= 0 ? args[jsonIdx + 1] : undefined;

const logIdx = args.indexOf('--log');
const logPath = logIdx >= 0 ? args[logIdx + 1] : 'docs/dogfood/m5-log.md';
const logMarkdown = logPath && existsSync(logPath) ? readFileSync(logPath, 'utf8') : undefined;

const result = await runSyntheticM5({
  runQuery: async (sqlFile) => (await run('psql', ['-tA', '-f', sqlFile], { env: { ...process.env, PGDATABASE: url } })).stdout,
  clock: new SystemClock(),
  logMarkdown,
  k5Approved: args.includes('--k5-approved'),
});
if (jsonPath) writeFileSync(jsonPath, JSON.stringify(result.input, null, 2) + '\n');
process.stdout.write(result.markdown + '\n');
process.exit(result.report.verdict === 'NO_GO' ? 1 : 3);
