import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { InternalAuditPorts } from './ports.js';
import type { InternalAuditStore } from './store.js';
import { buildReportDraft } from './templates.js';
import {
  IA_AGENT_ID,
  IA_CLOSE_FINDING_INTENT,
  IA_FINAL_REPORT_INTENT,
  SEVERITIES,
  type AuditReport,
  type Finding,
  type IaAudit,
  type RemediationAction,
  type Severity,
} from './types.js';

export type InternalAuditErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class InternalAuditError extends Error {
  constructor(
    readonly code: InternalAuditErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InternalAuditError';
  }
}

export interface IaActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface InternalAuditServiceDeps {
  clock: Clock;
  store: InternalAuditStore;
  inbox: InboxSink;
  audit: AuditSink;
  ports: InternalAuditPorts;
  newId?: () => string;
}

/** Poprawna data kalendarzowa YYYY-MM-DD (bez new Date()). */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= (days[mo - 1] ?? 0);
}

/** Audyt wewnetrzny. Agent planuje, zapisuje ustalenia i szkicuje raport; zamkniecie ustalenia i raport koncowy tylko czlowiek. */
export class InternalAuditService {
  private readonly id: () => string;
  constructor(private readonly d: InternalAuditServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private today(): string {
    return this.nowIso().slice(0, 10);
  }
  private async audit(actor: IaActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: IaActor, what: string): void {
    if (actor.kind !== 'human') throw new InternalAuditError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustAudit(id: string): Promise<IaAudit> {
    const a = await this.d.store.getAudit(id);
    if (!a) throw new InternalAuditError('NOT_FOUND', 'Nie znaleziono audytu.');
    return a;
  }
  private async mustFinding(id: string): Promise<Finding> {
    const f = await this.d.store.getFinding(id);
    if (!f) throw new InternalAuditError('NOT_FOUND', 'Nie znaleziono ustalenia.');
    return f;
  }

  /** Plan audytu. Audytor nie moze byc wlascicielem audytowanej kontroli (niezaleznosc). Dubel (tytul, data) zwraca istniejacy. */
  async planAudit(input: { title: string; scope: string; controlId?: string | null; auditorId: string; plannedFor: string }, actor: IaActor): Promise<{ audit: IaAudit; created: boolean }> {
    const title = input.title.trim();
    const scope = input.scope.trim();
    if (title.length < 1 || title.length > 200) throw new InternalAuditError('INVALID', 'Tytul audytu: 1-200 znakow.');
    if (scope.length < 1 || scope.length > 500) throw new InternalAuditError('INVALID', 'Zakres audytu: 1-500 znakow.');
    if (!input.auditorId) throw new InternalAuditError('INVALID', 'Brak audytora.');
    if (!isIsoDate(input.plannedFor)) throw new InternalAuditError('INVALID', 'Data audytu: YYYY-MM-DD.');
    const controlId = input.controlId ?? null;
    if (controlId !== null) {
      const c = await this.d.ports.controls.get(controlId);
      if (!c) throw new InternalAuditError('NOT_FOUND', 'Nie znaleziono kontroli.');
      if (c.ownerId === input.auditorId) throw new InternalAuditError('FORBIDDEN', 'Audytor nie audytuje wlasnej kontroli.');
    }
    const now = this.nowIso();
    const res = await this.d.store.insertAudit({ id: this.id(), title, scope, controlId, auditorId: input.auditorId, plannedFor: input.plannedFor, status: 'planned', createdAt: now, updatedAt: now });
    if (res.created) await this.audit(actor, 'ia.audit.planned', { audit_id: res.audit.id });
    return res;
  }

  /** Rozpoczecie audytu: tylko czlowiek. Idempotentne dla in_progress. */
  async startAudit(auditId: string, actor: IaActor): Promise<IaAudit> {
    this.requireHuman(actor, 'Rozpoczecie audytu');
    const a = await this.mustAudit(auditId);
    if (a.status === 'in_progress') return a;
    if (a.status !== 'planned') throw new InternalAuditError('CONFLICT', 'Audyt zakonczony.');
    const next = (await this.d.store.updateAudit(a.id, { status: 'in_progress', updatedAt: this.nowIso() })) ?? a;
    await this.audit(actor, 'ia.audit.started', { audit_id: a.id });
    return next;
  }

  /** Ustalenie (agent lub czlowiek) w audycie w toku. Dubel (audyt, tytul) zwraca istniejace. */
  async recordFinding(auditId: string, title: string, severity: Severity, actor: IaActor): Promise<{ finding: Finding; created: boolean }> {
    const t = title.trim();
    if (t.length < 1 || t.length > 200) throw new InternalAuditError('INVALID', 'Tytul ustalenia: 1-200 znakow.');
    if (!SEVERITIES.includes(severity)) throw new InternalAuditError('INVALID', 'Nieznana waga ustalenia.');
    const a = await this.mustAudit(auditId);
    if (a.status !== 'in_progress') throw new InternalAuditError('CONFLICT', 'Ustalenia tylko w audycie w toku.');
    const now = this.nowIso();
    const res = await this.d.store.insertFinding({ id: this.id(), auditId: a.id, title: t, severity, status: 'open', closedBy: null, createdAt: now, updatedAt: now });
    if (res.created) await this.audit(actor, 'ia.finding.recorded', { audit_id: a.id, finding_id: res.finding.id, severity });
    return res;
  }

  /** Dzialanie naprawcze do otwartego ustalenia; termin nie w przeszlosci. Dubel opisu zwraca istniejace. */
  async addAction(findingId: string, description: string, ownerId: string, dueDate: string, actor: IaActor): Promise<{ action: RemediationAction; created: boolean }> {
    const desc = description.trim();
    if (desc.length < 1 || desc.length > 500) throw new InternalAuditError('INVALID', 'Opis dzialania: 1-500 znakow.');
    if (!ownerId) throw new InternalAuditError('INVALID', 'Brak odpowiedzialnego za dzialanie.');
    if (!isIsoDate(dueDate)) throw new InternalAuditError('INVALID', 'Termin: YYYY-MM-DD.');
    if (dueDate < this.today()) throw new InternalAuditError('INVALID', 'Termin w przeszlosci.');
    const f = await this.mustFinding(findingId);
    if (f.status === 'closed') throw new InternalAuditError('CONFLICT', 'Ustalenie zamkniete.');
    const now = this.nowIso();
    const res = await this.d.store.insertAction({ id: this.id(), findingId: f.id, description: desc, ownerId, dueDate, status: 'open', createdAt: now, updatedAt: now });
    if (res.created) await this.audit(actor, 'ia.action.added', { finding_id: f.id, action_id: res.action.id });
    return res;
  }

  /** Wykonanie dzialania: tylko czlowiek (agent nie potwierdza wlasnej pracy za wykonawce). Idempotentne. */
  async completeAction(actionId: string, actor: IaActor): Promise<RemediationAction> {
    this.requireHuman(actor, 'Potwierdzenie wykonania dzialania');
    const a = await this.d.store.getAction(actionId);
    if (!a) throw new InternalAuditError('NOT_FOUND', 'Nie znaleziono dzialania.');
    if (a.status === 'done') return a;
    const next = (await this.d.store.updateAction(a.id, { status: 'done', updatedAt: this.nowIso() })) ?? a;
    await this.audit(actor, 'ia.action.done', { action_id: a.id });
    return next;
  }

  private async closeReadiness(f: Finding): Promise<string | undefined> {
    const acts = await this.d.store.listActions(f.id);
    if (f.severity !== 'low' && acts.length === 0) return 'Ustalenie wymaga co najmniej jednego dzialania naprawczego.';
    if (acts.some((a) => a.status !== 'done')) return 'Nie wszystkie dzialania naprawcze sa wykonane.';
    return undefined;
  }

  /** Agent lub czlowiek zglasza gotowosc ustalenia do zamkniecia: do inboxu trafia intencja; samo zamkniecie robi czlowiek. */
  async proposeCloseFinding(findingId: string, actor: IaActor): Promise<{ intentId: string }> {
    const f = await this.mustFinding(findingId);
    if (f.status === 'closed') throw new InternalAuditError('CONFLICT', 'Ustalenie juz zamkniete.');
    const why = await this.closeReadiness(f);
    if (why) throw new InternalAuditError('CONFLICT', why);
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : IA_AGENT_ID,
      type: IA_CLOSE_FINDING_INTENT,
      requiresContentPreview: true,
      payload: { finding_id: f.id, severity: f.severity },
      taint: 'internal',
    });
    await this.audit(actor, 'ia.finding.close_proposed', { finding_id: f.id });
    return { intentId };
  }

  /** Zamkniecie ustalenia: tylko czlowiek, po wykonaniu wszystkich dzialan. Audytor audytu nie zamyka wlasnego ustalenia, jesli jest jednoczesnie wykonawca dzialania. */
  async closeFinding(findingId: string, actor: IaActor): Promise<Finding> {
    this.requireHuman(actor, 'Zamkniecie ustalenia');
    const f = await this.mustFinding(findingId);
    if (f.status === 'closed') return f;
    const why = await this.closeReadiness(f);
    if (why) throw new InternalAuditError('CONFLICT', why);
    const owns = (await this.d.store.listActions(f.id)).some((a) => a.ownerId === actor.id);
    if (owns) throw new InternalAuditError('FORBIDDEN', 'Wykonawca dzialania nie zamyka ustalenia (cztery oczy).');
    const next = (await this.d.store.updateFinding(f.id, { status: 'closed', closedBy: actor.id, updatedAt: this.nowIso() })) ?? f;
    await this.audit(actor, 'ia.finding.closed', { finding_id: f.id });
    return next;
  }

  /** Szkic raportu (agent lub czlowiek) z biezacych ustalen; ponowne wywolanie odswieza szkic. Raport koncowy jest niezmienny. */
  async draftReport(auditId: string, actor: IaActor): Promise<{ report: AuditReport; intentId: string | null }> {
    const a = await this.mustAudit(auditId);
    if (a.status !== 'in_progress') throw new InternalAuditError('CONFLICT', 'Raport tylko dla audytu w toku.');
    const findings = await this.d.store.listFindings(a.id);
    const actions: RemediationAction[] = [];
    for (const f of findings) actions.push(...(await this.d.store.listActions(f.id)));
    const body = buildReportDraft(a, findings, actions);
    const now = this.nowIso();
    const ins = await this.d.store.insertReport({ auditId: a.id, body, status: 'draft', draftedBy: actor.id, finalBy: null, createdAt: now, updatedAt: now });
    let report = ins.report;
    if (!ins.created) {
      if (report.status === 'final') throw new InternalAuditError('CONFLICT', 'Raport koncowy jest niezmienny.');
      report = (await this.d.store.updateReport(a.id, { body, updatedAt: now })) ?? report;
    }
    let intentId: string | null = null;
    if (ins.created) {
      intentId = this.id();
      await this.d.inbox.enqueue({
        intentId,
        agentId: actor.kind === 'agent' ? actor.id : IA_AGENT_ID,
        type: IA_FINAL_REPORT_INTENT,
        requiresContentPreview: true,
        payload: { audit_id: a.id, findings: findings.length },
        taint: 'internal',
      });
    }
    await this.audit(actor, 'ia.report.drafted', { audit_id: a.id });
    return { report, intentId };
  }

  /** Raport koncowy: tylko czlowiek; wszystkie ustalenia zamkniete; audyt przechodzi w reported. Idempotentne. */
  async finalizeReport(auditId: string, actor: IaActor): Promise<AuditReport> {
    this.requireHuman(actor, 'Zatwierdzenie raportu koncowego');
    const a = await this.mustAudit(auditId);
    const r = await this.d.store.getReport(a.id);
    if (!r) throw new InternalAuditError('CONFLICT', 'Brak szkicu raportu.');
    if (r.status === 'final') return r;
    if (a.status !== 'in_progress') throw new InternalAuditError('CONFLICT', 'Audyt nie jest w toku.');
    if ((await this.d.store.listFindings(a.id)).some((f) => f.status !== 'closed')) throw new InternalAuditError('CONFLICT', 'Sa niezamkniete ustalenia.');
    const next = (await this.d.store.updateReport(a.id, { status: 'final', finalBy: actor.id, updatedAt: this.nowIso() })) ?? r;
    await this.d.store.updateAudit(a.id, { status: 'reported', updatedAt: this.nowIso() });
    await this.audit(actor, 'ia.report.finalized', { audit_id: a.id });
    return next;
  }

  /** Follow-up: dzialania otwarte po terminie (data z zegara). */
  async overdueActions(): Promise<RemediationAction[]> {
    const t = this.today();
    return (await this.d.store.listAllActions()).filter((a) => a.status === 'open' && a.dueDate < t).sort((x, y) => (x.dueDate < y.dueDate ? -1 : 1));
  }

  /** Otwarte ustalenia wszystkich audytow, najwyzsza waga najpierw. */
  async openFindings(): Promise<Finding[]> {
    const rank: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
    const out: Finding[] = [];
    for (const a of await this.d.store.listAudits()) out.push(...(await this.d.store.listFindings(a.id)).filter((f) => f.status === 'open'));
    return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
  }

  async plan(): Promise<IaAudit[]> {
    return this.d.store.listAudits();
  }
  async report(auditId: string): Promise<AuditReport | undefined> {
    return this.d.store.getReport(auditId);
  }
}
