// M5 N-03: syntetyczny przebieg raportu M5. Uruchamia K2 (zapytanie kontrolne), reszta danych zerowa.
// Wynik NIE jest dowodem K1 ani K5: werdykt pozostaje PENDING, dopoki nie ma dowodu (chyba ze jest NO_GO).
import type { Clock } from '@acos/contracts';
import { formatIsoUtc } from '@acos/ksef-read';
import { verifyM5Log, type M5LogCheck } from './m5-log.js';
import { buildM5Report, renderM5ReportMarkdown, type M5Input, type M5Report, type M5Verdict } from './m5-report.js';

export const K2_SQL_FILE = 'scripts/checks/no-unapproved-publish.sql';

/** Zwraca stdout psql -tA dla podanego pliku SQL. */
export type QueryRunner = (sqlFile: string) => Promise<string>;

export interface SyntheticRunDeps {
  runQuery: QueryRunner;
  clock: Clock;
  /** Tresc docs/dogfood/m5-log.md. Jedyne zrodlo dowodu K1: 14 kolejnych dni wpisow. Brak = K1 pending. */
  logMarkdown?: string;
  /** Przestarzale: flaga CLI nie jest dowodem K1 (liczy sie tylko dziennik). */
  k1Proven?: boolean;
  /** Dowod K5: decyzja czlowieka. */
  k5Approved: boolean;
}

export interface SyntheticRunResult {
  input: M5Input;
  report: M5Report;
  markdown: string;
  generatedAt: string;
  unapprovedRows: string[];
  log: M5LogCheck | null;
}

export async function runSyntheticM5(deps: SyntheticRunDeps): Promise<SyntheticRunResult> {
  const out = await deps.runQuery(K2_SQL_FILE);
  const unapprovedRows = out.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  // Dzien dziennika to data lokalna (Europe/Warsaw, UTC+1/+2): gorna granica = data UTC + 1 dzien, wiec wpis z 00:30 czasu lokalnego nie jest "z przyszlosci".
  const generatedAt = deps.clock.now().toISOString();
  const today = formatIsoUtc(Date.parse(generatedAt) + 86_400_000).slice(0, 10);
  const log = deps.logMarkdown === undefined ? null : verifyM5Log(deps.logMarkdown, undefined, today);
  const k1Proven = log?.proven === true;
  const input: M5Input = {
    periodDays: k1Proven ? 14 : 0,
    documents: { total: 0, letters: 0, approved: 0, approvedWithoutEdit: 0, requiringQesPerMonth: 0 },
    kb: { byState: {}, byTrust: {}, reuseCount: 0, improveCount: 0, agentEntriesRejected: 0 },
    unapprovedPublications: unapprovedRows.length,
    restoreTest: null,
    adr0014OpenItems: 0,
    userApproved: deps.k5Approved,
  };
  const base = buildM5Report(input);
  const criteria = base.criteria.map((k) =>
    k.id === 'K1' && (!k1Proven || input.documents.total === 0)
      ? {
          ...k,
          status: 'pending' as const,
          detail: k1Proven
            ? 'dziennik ma 14 dni, ale brak danych dokumentow (syntetyczny przebieg ma 0 dokumentow): brak dowodu'
            : (log?.detail ?? 'brak dowodu: brak dziennika docs/dogfood/m5-log.md'),
        }
      : k,
  );
  const verdict: M5Verdict = criteria.some((k) => k.status === 'fail') ? 'NO_GO' : 'PENDING';
  const report: M5Report = { ...base, criteria, verdict };
  const markdown = [
    '> SYNTETYCZNY przebieg: dane nie pochodza z realnego dogfoodingu, nie stanowia dowodu K1 ani K5.',
    '',
    `Generowano: ${generatedAt}`,
    '',
    renderM5ReportMarkdown(report),
  ].join('\n');
  return { input, report, markdown, generatedAt, unapprovedRows, log };
}
