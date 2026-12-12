import { createError, type ActionableError, type ProcedureStep } from '@acos/contracts';
import { validateProcedureSteps, type ProcedureDirectory } from './raci-validator.js';

// M5-T05: Continuous SOP Improvement. Agent wykrywa powtarzalne poprawki ludzi, odrzucenia i wolne kroki,
// i TYLKO proponuje zmiane (status draft). Nowa wersja procedury powstaje wylacznie po decyzji czlowieka,
// przez sciezke z M5-T03 (pelna walidacja RACI). Evidence zawiera identyfikatory zdarzen i liczniki, nigdy dane osobowe.

export const SIGNAL_KINDS = ['human_correction', 'rejection', 'step_slow'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

export const TRIGGER_MIN_COUNT = 5;
export const TRIGGER_WINDOW_DAYS = 30;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^[a-z0-9_]{1,40}$/;

/** Zdarzenie zrodlowe: wylacznie identyfikatory i kody (dziennik poprawek z M4-T07, odrzucenia, czasy krokow). */
export interface SopSignal {
  eventId: string;
  kind: SignalKind;
  procedureId: string;
  stepNo: number;
  /** Kod rodzaju zmiany (np. reason_code z eval_corrections); bez tresci. */
  changeCode: string;
  at: Date;
}

export interface ProposalDiff {
  step_no: number;
  signal_kind: SignalKind;
  change_code: string;
}

export interface ProposalEvidence {
  event_ids: string[];
  count: number;
  window_days: number;
  window_start: string;
  window_end: string;
}

export interface ProposalDraft {
  procedureId: string;
  baseVersionId: string;
  diff: ProposalDiff;
  evidence: ProposalEvidence;
}

export type ProposalStatus = 'draft' | 'accepted' | 'rejected';

export interface SopProposal extends ProposalDraft {
  id: string;
  status: ProposalStatus;
  decidedByPersonId: string | null;
}

/** Dozwolone klucze evidence i diff (test statyczny pol: brak miejsca na dane osobowe). */
export const EVIDENCE_KEYS: readonly string[] = ['event_ids', 'count', 'window_days', 'window_start', 'window_end'];
export const DIFF_KEYS: readonly string[] = ['step_no', 'signal_kind', 'change_code'];

const DAY_MS = 86_400_000;

/**
 * Grupuje sygnaly po (procedura, krok, rodzaj, kod zmiany); grupa o co najmniej 5 zdarzeniach w oknie 30 dni
 * konczacym sie w `now` daje propozycje. `baseVersions` mapuje procedure_id na biezaca wersje (brak = pomijamy).
 */
export function detectProposals(
  signals: readonly SopSignal[],
  now: Date,
  baseVersions: ReadonlyMap<string, string>,
): ProposalDraft[] {
  const from = now.getTime() - TRIGGER_WINDOW_DAYS * DAY_MS;
  const groups = new Map<string, SopSignal[]>();
  for (const s of signals) {
    const t = s.at.getTime();
    if (t < from || t > now.getTime()) continue;
    if (!UUID_RE.test(s.eventId) || !CODE_RE.test(s.changeCode)) continue;
    const key = [s.procedureId, s.stepNo, s.kind, s.changeCode].join('|');
    const g = groups.get(key);
    if (g) g.push(s);
    else groups.set(key, [s]);
  }
  const out: ProposalDraft[] = [];
  for (const g of groups.values()) {
    const ids = [...new Set(g.map((s) => s.eventId))].sort();
    if (ids.length < TRIGGER_MIN_COUNT) continue;
    const first = g[0]!;
    const base = baseVersions.get(first.procedureId);
    if (!base) continue;
    out.push({
      procedureId: first.procedureId,
      baseVersionId: base,
      diff: { step_no: first.stepNo, signal_kind: first.kind, change_code: first.changeCode },
      evidence: {
        event_ids: ids,
        count: ids.length,
        window_days: TRIGGER_WINDOW_DAYS,
        window_start: new Date(from).toISOString(),
        window_end: now.toISOString(),
      },
    });
  }
  return out.sort((a, b) => b.evidence.count - a.evidence.count || a.procedureId.localeCompare(b.procedureId));
}

/** Walidacja zapisu: evidence musi wskazywac zdarzenia zrodlowe i nie moze miec obcych pol. Zwraca liste bledow. */
export function evidenceProblems(ev: unknown): string[] {
  if (typeof ev !== 'object' || ev === null || Array.isArray(ev)) return ['evidence: jest wymagane'];
  const o = ev as Record<string, unknown>;
  const problems: string[] = [];
  for (const k of Object.keys(o)) if (!EVIDENCE_KEYS.includes(k)) problems.push(`evidence: niedozwolone pole ${k}`);
  const ids = o['event_ids'];
  if (!Array.isArray(ids) || ids.length === 0) problems.push('evidence.event_ids: wymagana niepusta lista identyfikatorow zdarzen');
  else if (!ids.every((i) => typeof i === 'string' && UUID_RE.test(i))) problems.push('evidence.event_ids: kazdy element musi byc uuid');
  else if (o['count'] !== ids.length) problems.push('evidence.count: musi rownac sie liczbie zdarzen');
  return problems;
}

export function diffProblems(diff: unknown): string[] {
  if (typeof diff !== 'object' || diff === null || Array.isArray(diff)) return ['diff: jest wymagany'];
  const o = diff as Record<string, unknown>;
  const problems = Object.keys(o).filter((k) => !DIFF_KEYS.includes(k)).map((k) => `diff: niedozwolone pole ${k}`);
  if (!Number.isInteger(o['step_no']) || (o['step_no'] as number) < 1) problems.push('diff.step_no: liczba calkowita >= 1');
  if (!SIGNAL_KINDS.includes(o['signal_kind'] as SignalKind)) problems.push('diff.signal_kind: nieznany rodzaj');
  if (typeof o['change_code'] !== 'string' || !CODE_RE.test(o['change_code'])) problems.push('diff.change_code: kod [a-z0-9_]');
  return problems;
}

type Code = 'VALIDATION_FAILED' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND';
const err = (code: Code, message: string, cid: string, fields?: string[]): ActionableError =>
  createError({
    code,
    message,
    correlation_id: cid,
    ...(fields ? { field_errors: fields.map((f) => ({ field: f.split(':')[0]!, message: f })) } : {}),
  });

export type Result<T> = { ok: true; value: T } | { ok: false; error: ActionableError };

export interface SopProposalStore {
  insert(draft: ProposalDraft): Promise<SopProposal>;
  get(id: string): Promise<SopProposal | null>;
  /** Przejscie draft -> accepted|rejected; false gdy propozycja nie jest juz w stanie draft. */
  decide(id: string, status: 'accepted' | 'rejected', personId: string, at: Date): Promise<boolean>;
}

/** Sciezka z M5-T03: tworzy nowa niemutowalna wersje procedury. */
export interface ProcedureVersionWriter {
  currentVersionId(procedureId: string): Promise<string | null>;
  createVersion(input: {
    procedureId: string;
    steps: ProcedureStep[];
    createdByActor: string;
    approvedByPersonId: string;
    approvedAt: Date;
  }): Promise<{ versionId: string }>;
}

export interface Decider {
  id: string;
  kind: 'human' | 'agent';
  isActive: boolean;
}

/** Zapis propozycji (status draft). Bez evidence lub z niepoprawnym diff zapis jest odrzucany. */
export async function recordProposal(store: SopProposalStore, draft: ProposalDraft, cid: string): Promise<Result<SopProposal>> {
  const problems = [...evidenceProblems(draft.evidence), ...diffProblems(draft.diff)];
  if (problems.length) return { ok: false, error: err('VALIDATION_FAILED', 'Propozycja zmiany SOP jest niepoprawna.', cid, problems) };
  return { ok: true, value: await store.insert(draft) };
}

function humanOnly(d: Decider, cid: string): ActionableError | null {
  return d.kind === 'human' && d.isActive ? null : err('FORBIDDEN', 'Decyzje o zmianie procedury podejmuje tylko aktywny czlowiek.', cid);
}

export async function rejectProposal(store: SopProposalStore, id: string, decider: Decider, now: Date, cid: string): Promise<Result<void>> {
  const denied = humanOnly(decider, cid);
  if (denied) return { ok: false, error: denied };
  if (!(await store.decide(id, 'rejected', decider.id, now))) return { ok: false, error: err('CONFLICT', 'Propozycja nie jest w stanie draft.', cid) };
  return { ok: true, value: undefined };
}

/**
 * Akceptacja: tylko czlowiek, propozycja w stanie draft, baza zgodna z biezaca wersja, pelna walidacja RACI
 * nowych krokow (podaje je jawnie zatwierdzajacy); dopiero potem powstaje nowa wersja i zamkniecie propozycji.
 */
export async function acceptProposal(
  deps: { store: SopProposalStore; writer: ProcedureVersionWriter; directory: ProcedureDirectory },
  id: string,
  decider: Decider,
  newSteps: ProcedureStep[],
  now: Date,
  cid: string,
): Promise<Result<{ versionId: string }>> {
  const denied = humanOnly(decider, cid);
  if (denied) return { ok: false, error: denied };
  const p = await deps.store.get(id);
  if (!p) return { ok: false, error: err('NOT_FOUND', 'Nie znaleziono propozycji.', cid) };
  if (p.status !== 'draft') return { ok: false, error: err('CONFLICT', 'Propozycja zostala juz rozstrzygnieta.', cid) };
  const current = await deps.writer.currentVersionId(p.procedureId);
  if (current !== p.baseVersionId) return { ok: false, error: err('CONFLICT', 'Procedura ma nowsza wersje niz baza propozycji; wygeneruj propozycje ponownie.', cid) };
  const v = validateProcedureSteps(newSteps, deps.directory);
  if (!v.ok) return { ok: false, error: v.error };
  if (!(await deps.store.decide(id, 'accepted', decider.id, now))) return { ok: false, error: err('CONFLICT', 'Propozycja nie jest w stanie draft.', cid) };
  const { versionId } = await deps.writer.createVersion({
    procedureId: p.procedureId,
    steps: newSteps,
    createdByActor: 'agent:sop-improvement',
    approvedByPersonId: decider.id,
    approvedAt: now,
  });
  return { ok: true, value: { versionId } };
}
