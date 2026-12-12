import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { PAYROLL_MAX_RETENTION_DAYS, PAYROLL_MIN_RETENTION_DAYS } from '../compliance/retention-minimums.js';
import type { PayrollStore } from './store.js';
import { PAYROLL_AGENT_ID, PAYROLL_APPROVE_INTENT, type ApprovalKind, type ContractKind, type DeductionsPort, type DraDraft, type Employee, type PayoutDraft, type PayrollRun, type RunLine, type Timesheet } from './types.js';
import { refHash } from '../audit/meta.js';

export type PayrollErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class PayrollError extends Error {
  constructor(
    readonly code: PayrollErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PayrollError';
  }
}

export interface PayrollActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface PayrollServiceDeps {
  clock: Clock;
  store: PayrollStore;
  deductions: DeductionsPort;
  inbox: InboxSink;
  audit: AuditSink;
  /** Retencja danych placowych w dniach (RODO); domyslnie 1095. */
  retentionDays?: number;
  newId?: () => string;
}

export const DEFAULT_PAYROLL_RETENTION_DAYS = PAYROLL_MIN_RETENTION_DAYS;
/** Norma godzin w miesiacu i dni robocze do proporcji nieobecnosci (parametry uproszczone, jawne). */
export const MONTH_NORM_HOURS = 160;
export const MONTH_NORM_DAYS = 21;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const CONTRACTS: readonly ContractKind[] = ['employment', 'mandate', 'b2b'];
const validMinor = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const intIn = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

/**
 * Place i czas pracy. System liczy tylko SZKIC listy plac i DRA; zatwierdzenie wylacznie czlowiek.
 * Wyplata i wysylka DRA nie sa wykonywane: powstaje szkic polecenia wyplaty po zatwierdzeniu listy.
 */
export class PayrollService {
  private readonly id: () => string;
  private readonly retentionDays: number;
  constructor(private readonly d: PayrollServiceDeps) {
    this.id = d.newId ?? randomUUID;
    const r = d.retentionDays ?? DEFAULT_PAYROLL_RETENTION_DAYS;
    this.retentionDays = Number.isInteger(r) && r >= PAYROLL_MIN_RETENTION_DAYS && r <= PAYROLL_MAX_RETENTION_DAYS ? r : DEFAULT_PAYROLL_RETENTION_DAYS;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private retentionDay(): string {
    return new Date(this.d.clock.now().getTime() + this.retentionDays * 86_400_000).toISOString().slice(0, 10);
  }
  private async audit(actor: PayrollActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private mustHuman(actor: PayrollActor, what: string): void {
    if (actor.kind !== 'human') throw new PayrollError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustRun(id: string): Promise<PayrollRun> {
    const r = await this.d.store.getRun(id);
    if (!r) throw new PayrollError('NOT_FOUND', 'Nie znaleziono listy plac.');
    return r;
  }

  /** Dodanie pracownika (pseudonim uuid) i stawki: wylacznie czlowiek; idempotentne. */
  async addEmployee(input: { employeeRef: string; contractKind: ContractKind; baseMinor: number }, actor: PayrollActor): Promise<{ employee: Employee; created: boolean }> {
    this.mustHuman(actor, 'Dodanie pracownika do plac');
    if (!UUID_RE.test(input.employeeRef)) throw new PayrollError('INVALID', 'Pracownik: identyfikator uuid.');
    if (!CONTRACTS.includes(input.contractKind)) throw new PayrollError('INVALID', 'Rodzaj umowy: employment, mandate lub b2b.');
    if (!validMinor(input.baseMinor)) throw new PayrollError('INVALID', 'Stawka: liczba calkowita nieujemna.');
    const r = await this.d.store.insertEmployee({ employeeRef: input.employeeRef, contractKind: input.contractKind, baseMinor: input.baseMinor, active: true, retentionUntil: null, createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'payroll.employee.added', { ref_hash: refHash(input.employeeRef) });
    return r;
  }

  /** Zmiana stawki: wylacznie czlowiek; dotyczy kolejnych przeliczen (zatwierdzona lista jest niezmienna). */
  async changeBase(employeeRef: string, baseMinor: number, actor: PayrollActor): Promise<Employee> {
    this.mustHuman(actor, 'Zmiana stawki');
    if (!validMinor(baseMinor)) throw new PayrollError('INVALID', 'Stawka: liczba calkowita nieujemna.');
    const e = await this.d.store.updateEmployee(employeeRef, { baseMinor });
    if (!e) throw new PayrollError('NOT_FOUND', 'Nie znaleziono pracownika.');
    await this.audit(actor, 'payroll.employee.base_changed', { ref_hash: refHash(employeeRef) });
    return e;
  }

  /** Zakonczenie wspolpracy: nieaktywny pracownik dostaje date retencji danych; tylko czlowiek. */
  async deactivateEmployee(employeeRef: string, actor: PayrollActor): Promise<Employee> {
    this.mustHuman(actor, 'Dezaktywacja pracownika');
    const e = await this.d.store.updateEmployee(employeeRef, { active: false, retentionUntil: this.retentionDay() });
    if (!e) throw new PayrollError('NOT_FOUND', 'Nie znaleziono pracownika.');
    await this.audit(actor, 'payroll.employee.deactivated', { ref_hash: refHash(employeeRef) });
    return e;
  }

  /** Czas pracy za okres; nadpisuje wpis dopoki lista za okres nie jest zatwierdzona. */
  async recordTimesheet(input: { employeeRef: string; period: string; hoursWorked: number; overtimeHours?: number; absenceDays?: number }, actor: PayrollActor): Promise<Timesheet> {
    const overtime = input.overtimeHours ?? 0;
    const absence = input.absenceDays ?? 0;
    if (!PERIOD_RE.test(input.period)) throw new PayrollError('INVALID', 'Okres: RRRR-MM.');
    if (!intIn(input.hoursWorked, 0, 744) || !intIn(overtime, 0, 744) || !intIn(absence, 0, 31)) throw new PayrollError('INVALID', 'Godziny: 0-744, nadgodziny: 0-744, nieobecnosci: 0-31 dni (liczby calkowite).');
    const e = await this.d.store.getEmployee(input.employeeRef);
    if (!e) throw new PayrollError('NOT_FOUND', 'Nie znaleziono pracownika.');
    if (!e.active) throw new PayrollError('CONFLICT', 'Pracownik nieaktywny.');
    const run = await this.d.store.getRunByPeriod(input.period);
    if (run && run.status === 'approved') throw new PayrollError('CONFLICT', 'Lista za ten okres jest zatwierdzona.');
    const t: Timesheet = { employeeRef: e.employeeRef, period: input.period, hoursWorked: input.hoursWorked, overtimeHours: overtime, absenceDays: absence, retentionUntil: this.retentionDay() };
    await this.d.store.upsertTimesheet(t);
    await this.audit(actor, 'payroll.timesheet.recorded', { ref_hash: refHash(e.employeeRef), period: input.period });
    return t;
  }

  /** Retencja RODO: usuwa wygasle wpisy czasu pracy. Zwraca liczbe usunietych. */
  async purgeExpired(actor: PayrollActor): Promise<number> {
    const n = await this.d.store.purgeTimesheets(this.d.clock.now().toISOString().slice(0, 10));
    if (n > 0) await this.audit(actor, 'payroll.retention.purged', { count: n });
    return n;
  }

  private async compute(e: Employee, t: Timesheet, period: string): Promise<{ gross: number; deductions: number; net: number }> {
    const overtimeRate = Math.floor((e.baseMinor * 15) / (MONTH_NORM_HOURS * 10));
    const absenceCut = Math.floor((e.baseMinor * t.absenceDays) / MONTH_NORM_DAYS);
    const gross = Math.max(0, e.baseMinor + t.overtimeHours * overtimeRate - absenceCut);
    const bps = await this.d.deductions.deductionBps(e.contractKind, period);
    if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new PayrollError('INVALID', 'Stawka potracen poza zakresem 0-10000 bps.');
    const deductions = Math.floor((gross * bps) / 10_000);
    return { gross, deductions, net: gross - deductions };
  }

  /** Szkic listy plac za okres; idempotentny (draft jest przeliczany, zatwierdzona zwracana bez zmian). Wymaga czasu pracy wszystkich aktywnych. */
  async prepareRun(period: string, actor: PayrollActor): Promise<{ run: PayrollRun; lines: RunLine[]; created: boolean }> {
    if (!PERIOD_RE.test(period)) throw new PayrollError('INVALID', 'Okres: RRRR-MM.');
    const existing = await this.d.store.getRunByPeriod(period);
    if (existing && existing.status === 'approved') return { run: existing, lines: await this.d.store.listLines(existing.id), created: false };
    const active = (await this.d.store.listEmployees()).filter((e) => e.active);
    if (active.length === 0) throw new PayrollError('INVALID', 'Brak aktywnych pracownikow.');
    const sheets = new Map((await this.d.store.listTimesheets(period)).map((t) => [t.employeeRef, t]));
    const missing = active.filter((e) => !sheets.has(e.employeeRef)).length;
    if (missing > 0) throw new PayrollError('INVALID', `Brak czasu pracy dla ${missing} aktywnych pracownikow.`);
    const ins = await this.d.store.insertRun({ id: this.id(), period, status: 'draft', approvedBy: null, approvedAt: null, retentionUntil: this.retentionDay(), createdAt: this.nowIso(), createdBy: actor.id });
    const lines: RunLine[] = [];
    for (const e of active) {
      const c = await this.compute(e, sheets.get(e.employeeRef) as Timesheet, period);
      lines.push({ runId: ins.run.id, employeeRef: e.employeeRef, grossMinor: c.gross, deductionsMinor: c.deductions, netMinor: c.net });
    }
    if (!(await this.d.store.replaceLines(ins.run.id, lines))) throw new PayrollError('CONFLICT', 'Lista zatwierdzona jest niezmienna.');
    await this.audit(actor, ins.created ? 'payroll.run.prepared' : 'payroll.run.recomputed', { run_id: ins.run.id, period, employees: lines.length });
    return { run: ins.run, lines, created: ins.created };
  }

  private async request(subjectId: string, kind: ApprovalKind, payload: Record<string, unknown>, actor: PayrollActor): Promise<{ intentId: string | null; created: boolean }> {
    if (!(await this.d.store.markApprovalRequest(subjectId, kind, this.nowIso()))) return { intentId: null, created: false };
    const intentId = this.id();
    // Payload bez danych osobowych i bez kwot indywidualnych: tylko identyfikatory, okres i liczby zbiorcze.
    await this.d.inbox.enqueue({ intentId, agentId: actor.kind === 'agent' ? actor.id : PAYROLL_AGENT_ID, type: PAYROLL_APPROVE_INTENT, requiresContentPreview: true, payload: { kind, ...payload }, taint: 'internal' });
    await this.audit(actor, 'payroll.approval_requested', { subject_id: subjectId, kind, intent_id: intentId });
    return { intentId, created: true };
  }

  async requestRunApproval(runId: string, actor: PayrollActor): Promise<{ intentId: string | null; created: boolean }> {
    const run = await this.mustRun(runId);
    if (run.status !== 'draft') throw new PayrollError('CONFLICT', 'Lista nie jest szkicem.');
    const lines = await this.d.store.listLines(run.id);
    if (lines.length === 0) throw new PayrollError('INVALID', 'Lista nie ma pozycji.');
    return this.request(run.id, 'run', { run_id: run.id, period: run.period, employees_count: lines.length }, actor);
  }

  /** Zatwierdzenie listy plac: wylacznie czlowiek. Nie wykonuje wyplaty. */
  async approveRun(runId: string, actor: PayrollActor): Promise<PayrollRun> {
    this.mustHuman(actor, 'Zatwierdzenie listy plac');
    const run = await this.mustRun(runId);
    // SoD: twórca listy nie zatwierdza własnej listy (egzekwowane też CHECK-iem w bazie, migracja 0510).
    if (run.createdBy !== null && run.createdBy === actor.id) throw new PayrollError('FORBIDDEN', 'Separacja obowiazkow: autor listy plac nie moze jej zatwierdzic.');
    if ((await this.d.store.listLines(run.id)).length === 0) throw new PayrollError('INVALID', 'Lista nie ma pozycji.');
    const next = await this.d.store.approveRun(run.id, actor.id, this.nowIso());
    if (!next) throw new PayrollError('CONFLICT', 'Lista juz zatwierdzona.');
    await this.audit(actor, 'payroll.run.approved', { run_id: run.id });
    return next;
  }

  /** Szkic polecenia wyplaty (tylko draft, tylko dla zatwierdzonej listy); system niczego nie wysyla. */
  async payoutDraft(runId: string): Promise<PayoutDraft> {
    const run = await this.mustRun(runId);
    if (run.status !== 'approved') throw new PayrollError('CONFLICT', 'Szkic wyplaty wymaga zatwierdzonej listy plac.');
    const lines = await this.d.store.listLines(run.id);
    return { runId: run.id, period: run.period, status: 'draft', items: lines.map((l) => ({ employeeRef: l.employeeRef, netMinor: l.netMinor })) };
  }

  /** Szkic DRA z zatwierdzonej listy; idempotentny po liscie. Wysylka do organu: poza systemem, po zatwierdzeniu przez czlowieka. */
  async buildDra(runId: string, actor: PayrollActor): Promise<{ dra: DraDraft; created: boolean }> {
    const run = await this.mustRun(runId);
    if (run.status !== 'approved') throw new PayrollError('CONFLICT', 'DRA wymaga zatwierdzonej listy plac.');
    const lines = await this.d.store.listLines(run.id);
    const r = await this.d.store.insertDra({
      id: this.id(),
      runId: run.id,
      period: run.period,
      status: 'draft',
      employeesCount: lines.length,
      totalGrossMinor: lines.reduce((s, l) => s + l.grossMinor, 0),
      totalDeductionsMinor: lines.reduce((s, l) => s + l.deductionsMinor, 0),
      approvedBy: null,
      approvedAt: null,
      createdAt: this.nowIso(),
    });
    if (r.created) await this.audit(actor, 'payroll.dra.drafted', { dra_id: r.dra.id, run_id: run.id });
    return r;
  }

  async requestDraApproval(draId: string, actor: PayrollActor): Promise<{ intentId: string | null; created: boolean }> {
    const dra = await this.d.store.getDra(draId);
    if (!dra) throw new PayrollError('NOT_FOUND', 'Nie znaleziono szkicu DRA.');
    if (dra.status !== 'draft') throw new PayrollError('CONFLICT', 'DRA juz zatwierdzona.');
    return this.request(dra.id, 'dra', { dra_id: dra.id, period: dra.period, employees_count: dra.employeesCount }, actor);
  }

  /** Zatwierdzenie szkicu DRA: wylacznie czlowiek. Nie wysyla deklaracji. */
  async approveDra(draId: string, actor: PayrollActor): Promise<DraDraft> {
    this.mustHuman(actor, 'Zatwierdzenie DRA');
    if (!(await this.d.store.getDra(draId))) throw new PayrollError('NOT_FOUND', 'Nie znaleziono szkicu DRA.');
    const next = await this.d.store.approveDra(draId, actor.id, this.nowIso());
    if (!next) throw new PayrollError('CONFLICT', 'DRA juz zatwierdzona.');
    await this.audit(actor, 'payroll.dra.approved', { dra_id: next.id });
    return next;
  }
}
