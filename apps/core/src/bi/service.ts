import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, textIn, type Actor } from '../w53-common/errors.js';
import type { MetricsSource } from './metrics-source.js';
import type { BiStore } from './store.js';
import { BI_AGENT_ID, BI_REPORT_PUBLISH_INTENT, type BiReport, type MetricDef, type MetricValue } from './types.js';

export interface BiServiceDeps {
  clock: Clock;
  store: BiStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;
const PERIOD_RE = /^\d{4}(-(Q[1-4]|H[12]|(0[1-9]|1[0-2])))?$/;

const checkCode = (code: string): string => {
  if (!CODE_RE.test(code)) throw new DomainError('INVALID', 'Kod metryki: male litery, cyfry i _, 2-64 znaki.');
  return code;
};
const checkPeriod = (p: string): string => {
  if (!PERIOD_RE.test(p)) throw new DomainError('INVALID', 'Okres: RRRR, RRRR-Qn, RRRR-Hn lub RRRR-MM.');
  return p;
};

/**
 * Analityka/BI: rejestr metryk z wartosciami okresowymi i raporty jako szkice.
 * Rozeslanie lub publikacja raportu poza firme wylacznie decyzja czlowieka innego niz autor; modul niczego nie wysyla.
 */
export class BiService {
  private readonly flow: ApprovalFlow<BiReport>;
  private readonly id: () => string;
  constructor(private readonly d: BiServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<BiReport>({
      clock: d.clock,
      store: d.store.reports,
      inbox: d.inbox,
      audit: d.audit,
      intentType: BI_REPORT_PUBLISH_INTENT,
      auditPrefix: 'bi.report',
      moduleAgentId: BI_AGENT_ID,
      noun: 'Raport',
      preview: (r) => ({ title: r.title, period: r.period, body: r.body }),
      newId: this.id,
    });
  }

  /** Rejestr idempotentny po kodzie: ponowna definicja zwraca istniejaca. */
  async defineMetric(input: { code: string; name: string; unit?: string; description?: string }, actor: Actor): Promise<{ metric: MetricDef; created: boolean }> {
    const m: MetricDef = {
      id: this.id(),
      code: checkCode(input.code),
      name: textIn(input.name, 1, 200, 'Nazwa'),
      unit: (input.unit ?? '').trim().slice(0, 20),
      description: (input.description ?? '').trim().slice(0, 1000),
      createdAt: this.flow.nowIso(),
    };
    const res = await this.d.store.insertMetric(m);
    if (res.created) await this.flow.audit(actor, 'metric_defined', { code: m.code });
    return res;
  }

  /** Wartosc punktowa metryki w okresie; ten sam (kod, okres) drugi raz zwraca zapisana. */
  async recordValue(input: { code: string; period: string; value: number }, actor: Actor): Promise<{ value: MetricValue; created: boolean }> {
    const code = checkCode(input.code);
    if (!Number.isFinite(input.value)) throw new DomainError('INVALID', 'Wartosc: liczba skonczona.');
    if (!(await this.d.store.getMetric(code))) throw new DomainError('NOT_FOUND', 'Metryka: nie znaleziono.');
    const v: MetricValue = { id: this.id(), metricCode: code, period: checkPeriod(input.period), value: input.value, createdAt: this.flow.nowIso() };
    const res = await this.d.store.insertValue(v);
    if (res.created) await this.flow.audit(actor, 'value_recorded', { code, period: v.period });
    return res;
  }

  /** Pobiera wartosci z portu zrodla (w tym module tylko syntetyczne) i zapisuje te, ktore zrodlo zna. */
  async syncFromSource(source: MetricsSource, codes: string[], period: string, actor: Actor): Promise<{ recorded: number; missing: string[] }> {
    checkPeriod(period);
    let recorded = 0;
    const missing: string[] = [];
    for (const code of codes) {
      const val = await source.fetch(checkCode(code), period);
      if (val === undefined) {
        missing.push(code);
        continue;
      }
      if ((await this.recordValue({ code, period, value: val }, actor)).created) recorded += 1;
    }
    return { recorded, missing };
  }

  listMetrics(): Promise<MetricDef[]> {
    return this.d.store.listMetrics();
  }
  listValues(code: string): Promise<MetricValue[]> {
    return this.d.store.listValues(checkCode(code));
  }

  async draftReport(input: { title: string; period: string; body: string }, actor: Actor): Promise<{ report: BiReport; created: boolean }> {
    const res = await this.flow.create(
      { id: this.id(), title: textIn(input.title, 1, 200, 'Tytul'), period: checkPeriod(input.period), body: textIn(input.body, 1, 20000, 'Tresc'), status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { report: res.item, created: res.created };
  }
  submitForApproval(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decide(id: string, approve: boolean, actor: Actor): Promise<BiReport> {
    return this.flow.decide(id, approve, actor);
  }
  markPublished(id: string, actor: Actor): Promise<BiReport> {
    return this.flow.markDone(id, actor);
  }
  listReports(status?: BiReport['status']): Promise<BiReport[]> {
    return this.flow.list(status);
  }
}
