import { z } from 'zod';
import { hashText } from './eval-feedback.js';
import type { PromptChange } from './eval-feedback.js';

// W20: runner regresji zmian promptow (M2-T06). Uruchamia przypadki golden/eval_corrections wzgledem kandydata
// przez wstrzykiwalny port modelu. Wynik zapisuje; brak przypadkow nigdy nie jest zielony.

export const ENTITY_RE = /^procedure:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:step:\d+$/i;

export const RegressionCaseSchema = z
  .object({
    id: z.string().min(1),
    /** Encja `procedure:<uuid>:step:<n>`. */
    entity: z.string().regex(ENTITY_RE),
    input: z.string(),
    /** sha256 oczekiwanego wyniku (afterHash korekty lub hash zlotej odpowiedzi). */
    expectedHash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type RegressionCase = z.infer<typeof RegressionCaseSchema>;

export interface RegressionCaseSource {
  list(): Promise<RegressionCase[]> | RegressionCase[];
}

/** Port modelu: generuje wynik dla przypadku z kandydatem promptu (change.newHash). */
export interface RegressionModelPort {
  /** Nazwa modelu do zapisu w wierszach regresji (opcjonalna). */
  name?: string;
  generate(i: { change: PromptChange; case: RegressionCase }): Promise<string>;
}

/** Wynik pojedynczego przypadku (do trwalego zapisu wierszy regresji). */
export interface RegressionCaseOutcome {
  caseId: string;
  entity: string;
  expectedHash: string;
  /** Hash wyniku modelu; null gdy wywolanie modelu sie nie powiodlo. */
  actualHash: string | null;
  passed: boolean;
}

export interface RegressionResult {
  changeId: string;
  passed: boolean;
  total: number;
  passedCount: number;
  failedCount: number;
  passRate: number;
  threshold: number;
  failedCaseIds: string[];
  /** Szczegoly per przypadek; magazyn trwaly zapisuje z nich wiersze (opcjonalne, zgodne wstecz). */
  caseOutcomes?: RegressionCaseOutcome[];
  /** Nazwa modelu (z portu), do zapisu w wierszach regresji. */
  model?: string;
}

export interface RegressionResultStore {
  save(r: RegressionResult): Promise<void> | void;
  latest(changeId: string): Promise<RegressionResult | undefined> | RegressionResult | undefined;
}

export class InMemoryRegressionResultStore implements RegressionResultStore {
  private readonly rows = new Map<string, RegressionResult>();
  save(r: RegressionResult): void {
    this.rows.set(r.changeId, { ...r, failedCaseIds: [...r.failedCaseIds] });
  }
  latest(changeId: string): RegressionResult | undefined {
    const r = this.rows.get(changeId);
    return r ? { ...r, failedCaseIds: [...r.failedCaseIds] } : undefined;
  }
}

export class RegressionRunner {
  private readonly threshold: number;

  constructor(
    private readonly deps: {
      cases: RegressionCaseSource;
      model: RegressionModelPort;
      results: RegressionResultStore;
      /** Minimalny odsetek zaliczonych przypadkow (0..1], domyslnie 1. */
      threshold?: number;
    },
  ) {
    const t = deps.threshold ?? 1;
    if (!(t > 0 && t <= 1)) throw new Error('Prog regresji musi byc w przedziale (0, 1]');
    this.threshold = t;
  }

  async run(change: PromptChange): Promise<RegressionResult> {
    const cases = (await this.deps.cases.list()).map((c) => RegressionCaseSchema.parse(c));
    const failed: string[] = [];
    const caseOutcomes: RegressionCaseOutcome[] = [];
    for (const c of cases) {
      let ok = false;
      let actualHash: string | null = null;
      try {
        const out = await this.deps.model.generate({ change, case: c });
        actualHash = hashText(out);
        ok = actualHash === c.expectedHash;
      } catch {
        ok = false; // blad modelu = przypadek niezaliczony, nigdy zielony
      }
      if (!ok) failed.push(c.id);
      caseOutcomes.push({ caseId: c.id, entity: c.entity, expectedHash: c.expectedHash, actualHash, passed: ok });
    }
    const total = cases.length;
    const passedCount = total - failed.length;
    const passRate = total === 0 ? 0 : passedCount / total;
    const result: RegressionResult = {
      changeId: change.id,
      passed: total > 0 && passRate >= this.threshold,
      total,
      passedCount,
      failedCount: failed.length,
      passRate,
      threshold: this.threshold,
      failedCaseIds: failed,
      caseOutcomes,
      ...(this.deps.model.name ? { model: this.deps.model.name } : {}),
    };
    await this.deps.results.save(result);
    return result;
  }
}
