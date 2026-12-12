import { createHash, randomUUID } from 'node:crypto';

// M4-T07: poprawki czlowieka jako dane ewaluacyjne (wylacznie hashe i kod powodu, bez tresci i PII)
// oraz bramka zmian promptow: propozycja -> przebieg regresji (M2-T06) -> zatwierdzenie czlowieka -> aktywacja.
// Zadna sciezka nie zmienia promptu produkcyjnego automatycznie.

export const REASON_CODES = ['tone', 'facts', 'compliance', 'length', 'personalization', 'other'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export const hashText = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export interface EvalCorrection {
  id: string;
  entity: string;
  beforeHash: string;
  afterHash: string;
  reasonCode: ReasonCode;
  usableForEval: boolean;
}

export interface RecordCorrectionInput {
  entity: string;
  before: string;
  after: string;
  reasonCode: ReasonCode;
  usableForEval?: boolean;
}

export class InMemoryEvalCorrectionStore {
  private readonly rows: EvalCorrection[] = [];

  record(i: RecordCorrectionInput): EvalCorrection {
    if (!REASON_CODES.includes(i.reasonCode)) throw new Error(`Nieznany kod powodu: ${String(i.reasonCode)}`);
    if (i.before === i.after) throw new Error('Brak zmiany tresci: to nie jest poprawka');
    const row: EvalCorrection = {
      id: randomUUID(),
      entity: i.entity,
      beforeHash: hashText(i.before),
      afterHash: hashText(i.after),
      reasonCode: i.reasonCode,
      usableForEval: i.usableForEval ?? true,
    };
    this.rows.push(row);
    return { ...row };
  }

  list(): EvalCorrection[] {
    return this.rows.map((r) => ({ ...r }));
  }

  evalSet(): EvalCorrection[] {
    return this.list().filter((r) => r.usableForEval);
  }
}

export class PromptChangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PromptChangeError';
  }
}

export type PromptChangeStatus = 'proposed' | 'active';
export type Approver = { kind: 'human'; id: string } | { kind: 'agent'; id: string };

export interface PromptChange {
  id: string;
  promptId: string;
  newHash: string;
  proposedBy: string;
  status: PromptChangeStatus;
  regressionPassed: boolean | null;
  approvedBy: string | null;
}

export class PromptChangeGate {
  private readonly changes = new Map<string, PromptChange>();
  private readonly active = new Map<string, string>();

  propose(i: { promptId: string; newHash: string; proposedBy: string }): PromptChange {
    const c: PromptChange = { id: randomUUID(), ...i, status: 'proposed', regressionPassed: null, approvedBy: null };
    this.changes.set(c.id, c);
    return { ...c };
  }

  recordRegression(id: string, r: { passed: boolean }): void {
    this.must(id).regressionPassed = r.passed;
  }

  approve(id: string, by: Approver): void {
    if (by.kind !== 'human') throw new PromptChangeError('Zmiane promptu zatwierdza wylacznie czlowiek');
    this.must(id).approvedBy = by.id;
  }

  activate(id: string): PromptChange {
    const c = this.must(id);
    if (c.regressionPassed === null) throw new PromptChangeError('Brak przebiegu regresji');
    if (!c.regressionPassed) throw new PromptChangeError('Przebieg regresji nieudany');
    if (!c.approvedBy) throw new PromptChangeError('Brak zatwierdzenia czlowieka');
    c.status = 'active';
    this.active.set(c.promptId, c.newHash);
    return { ...c };
  }

  activeHash(promptId: string): string | undefined {
    return this.active.get(promptId);
  }

  list(): PromptChange[] {
    return [...this.changes.values()].map((c) => ({ ...c }));
  }

  get(id: string): PromptChange | undefined {
    const c = this.changes.get(id);
    return c ? { ...c } : undefined;
  }

  private must(id: string): PromptChange {
    const c = this.changes.get(id);
    if (!c) throw new PromptChangeError(`Brak zmiany ${id}`);
    return c;
  }
}
