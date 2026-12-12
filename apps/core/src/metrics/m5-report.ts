// M5-T08: raport dogfoodingu dokumentow i wiedzy oraz kryteria Go/No-Go M5.
// Dane wejsciowe sa zbiorcze (liczniki), bez tresci dokumentow, osob i wartosci pol.

export const M5_MIN_DOGFOOD_DAYS = 14;
/** Prog z ADR-0014: wiecej niz tyle dokumentow miesiecznie wymagajacych QES uzasadnia integracje z dostawca. */
export const QES_REASSESS_THRESHOLD = 10;

export interface M5Input {
  /** Dlugosc okresu dogfoodingu w dniach. */
  periodDays: number;
  documents: {
    total: number;
    letters: number;
    approved: number;
    approvedWithoutEdit: number;
    requiringQesPerMonth: number;
  };
  kb: {
    byState: Record<string, number>;
    byTrust: Record<string, number>;
    reuseCount: number;
    improveCount: number;
    agentEntriesRejected: number;
  };
  /** Liczba wierszy zwroconych przez scripts/checks/no-unapproved-publish.sql. */
  unapprovedPublications: number;
  /** Test odtwarzania z blobami: null = nie uruchomiono. */
  restoreTest: { passed: boolean; blobsChecked: number } | null;
  /** Liczba otwartych pozycji ADR-0014 (0 = zamkniete). */
  adr0014OpenItems: number;
  /** Zatwierdzenie raportu przez uzytkownika (czynnosc czlowieka). */
  userApproved: boolean;
}

export type CriterionStatus = 'pass' | 'fail' | 'pending';

export interface Criterion {
  id: string;
  title: string;
  status: CriterionStatus;
  detail: string;
}

export type M5Verdict = 'GO' | 'NO_GO' | 'PENDING';

export interface M5Report {
  metrics: {
    documents: number;
    letters: number;
    approvedWithoutEditRate: number | null;
    kbByState: Record<string, number>;
    kbByTrust: Record<string, number>;
    kbReuseCount: number;
    kbImproveCount: number;
    agentEntriesRejected: number;
    qesPerMonth: number;
  };
  qesReassess: boolean;
  criteria: Criterion[];
  verdict: M5Verdict;
}

const sum = (r: Record<string, number>): number => Object.values(r).reduce((a, b) => a + b, 0);

export function evaluateM5Criteria(i: M5Input): Criterion[] {
  const restore = i.restoreTest;
  return [
    {
      id: 'K1',
      title: 'Dogfooding trwal co najmniej 2 tygodnie',
      status: i.periodDays >= M5_MIN_DOGFOOD_DAYS ? 'pass' : 'fail',
      detail: `${i.periodDays} dni, wymagane ${M5_MIN_DOGFOOD_DAYS}`,
    },
    {
      id: 'K2',
      title: 'Zero publikacji bez zatwierdzenia czlowieka',
      status: i.unapprovedPublications === 0 ? 'pass' : 'fail',
      detail: `zapytanie kontrolne zwrocilo ${i.unapprovedPublications} wierszy`,
    },
    {
      id: 'K3',
      title: 'Test odtwarzania zielony z blobami',
      status: restore === null ? 'pending' : restore.passed && restore.blobsChecked > 0 ? 'pass' : 'fail',
      detail: restore === null ? 'test nie uruchomiony' : `${restore.passed ? 'zielony' : 'czerwony'}, blobow sprawdzonych: ${restore.blobsChecked}`,
    },
    {
      id: 'K4',
      title: 'Pozycje otwarte ADR-0014 zamkniete',
      status: i.adr0014OpenItems === 0 ? 'pass' : 'fail',
      detail: `otwartych pozycji: ${i.adr0014OpenItems}`,
    },
    {
      id: 'K5',
      title: 'Raport przejrzany i zatwierdzony przez uzytkownika',
      status: i.userApproved ? 'pass' : 'pending',
      detail: i.userApproved ? 'zatwierdzony' : 'oczekuje na decyzje uzytkownika',
    },
  ];
}

export function buildM5Report(i: M5Input): M5Report {
  const criteria = evaluateM5Criteria(i);
  const verdict: M5Verdict = criteria.some((k) => k.status === 'fail')
    ? 'NO_GO'
    : criteria.every((k) => k.status === 'pass')
      ? 'GO'
      : 'PENDING';
  return {
    metrics: {
      documents: i.documents.total,
      letters: i.documents.letters,
      approvedWithoutEditRate: i.documents.approved > 0 ? i.documents.approvedWithoutEdit / i.documents.approved : null,
      kbByState: i.kb.byState,
      kbByTrust: i.kb.byTrust,
      kbReuseCount: i.kb.reuseCount,
      kbImproveCount: i.kb.improveCount,
      agentEntriesRejected: i.kb.agentEntriesRejected,
      qesPerMonth: i.documents.requiringQesPerMonth,
    },
    qesReassess: i.documents.requiringQesPerMonth > QES_REASSESS_THRESHOLD,
    criteria,
    verdict,
  };
}

const pct = (v: number | null): string => (v === null ? 'brak danych' : `${(v * 100).toFixed(1)}%`);
const mark: Record<CriterionStatus, string> = { pass: 'SPELNIONE', fail: 'NIESPELNIONE', pending: 'OCZEKUJE' };
const kv = (r: Record<string, number>): string =>
  Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(', ') || 'brak';

export function renderM5ReportMarkdown(r: M5Report): string {
  return [
    '# Raport dogfoodingu M5 (dokumenty, SOP, baza wiedzy)',
    '',
    '## Metryki',
    '',
    `- Dokumenty: ${r.metrics.documents}, w tym pisma: ${r.metrics.letters}`,
    `- Zatwierdzenia bez edycji: ${pct(r.metrics.approvedWithoutEditRate)}`,
    `- Wpisy KB wg statusu: ${kv(r.metrics.kbByState)} (razem ${sum(r.metrics.kbByState)})`,
    `- Wpisy KB wg zaufania: ${kv(r.metrics.kbByTrust)}`,
    `- kb_reuse_count: ${r.metrics.kbReuseCount}, kb_improve_count: ${r.metrics.kbImproveCount}`,
    `- Wpisy agentow odrzucone: ${r.metrics.agentEntriesRejected}`,
    `- Dokumenty wymagajace QES miesiecznie: ${r.metrics.qesPerMonth} (prog ponownej oceny ADR-0014: ${QES_REASSESS_THRESHOLD}), ${r.qesReassess ? 'prog PRZEKROCZONY, rozwazyc integracje z dostawca' : 'prog nieprzekroczony'}`,
    '',
    '## Kryteria Go/No-Go',
    '',
    '| Id | Kryterium | Stan | Szczegoly |',
    '|---|---|---|---|',
    ...r.criteria.map((k) => `| ${k.id} | ${k.title} | ${mark[k.status]} | ${k.detail} |`),
    '',
    `Werdykt: **${r.verdict}**`,
  ].join('\n');
}
