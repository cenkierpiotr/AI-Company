import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  classifyTaintSource, createError, deriveTaint,
  type ActionableError, type AuditSink, type Clock, type TaintLevel,
} from '@acos/contracts';
import type { Delivery, Notification } from '../notify/policy.js';
import type { CaseHistorySource, HandoverRepo, PeopleDirectory } from './repos.js';
import { REASON_CODES, type Actor, type Handover, type HandoverContext, type HistoryEntry } from './types.js';

export interface HandoverNotifier {
  notify(personId: string, n: Notification): Promise<Delivery>;
}

export interface HandoverDeps {
  repo: HandoverRepo;
  people: PeopleDirectory;
  history: CaseHistorySource;
  audit: AuditSink;
  clock: Clock;
  notifier: HandoverNotifier;
  newId?: () => string;
}

export type Fail = { ok: false; error: ActionableError };

const CASE_REF = z.string().min(1).max(128).regex(/^[^\s@]+$/);
const ContextSchema = z.object({
  auditEntryIds: z.array(z.string().uuid()).max(500),
  piiRefs: z.array(z.string().uuid()).max(100),
  reasonPiiRef: z.string().uuid().optional(),
  taintSources: z.array(z.string().min(1).max(128).regex(/^[^\s@]+$/)).max(50),
}).strict();

const RequestSchema = z.object({
  caseRef: CASE_REF,
  toPerson: z.string().uuid(),
  reasonCode: z.enum(REASON_CODES),
  context: ContextSchema,
});

export interface RequestInput {
  actor: Actor;
  caseRef: string;
  toPerson: string;
  reasonCode: (typeof REASON_CODES)[number];
  context: { auditEntryIds: string[]; piiRefs: string[]; reasonPiiRef?: string; taintSources: string[] };
  correlationId: string;
}

export interface DecideInput {
  actor: Actor;
  handoverId: string;
  correlationId: string;
}

export interface ViewInput {
  actor: Actor;
  caseRef: string;
  correlationId: string;
}

export class HandoverService {
  private readonly newId: () => string;
  constructor(private readonly d: HandoverDeps) {
    this.newId = d.newId ?? randomUUID;
  }

  private fail(code: Parameters<typeof createError>[0]['code'], message: string, cid: string, field?: string): Fail {
    return {
      ok: false,
      error: createError({
        code, message, correlation_id: cid,
        ...(field ? { field_errors: [{ field, message }] } : {}),
      }),
    };
  }

  /** Tylko czlowiek-wlasciciel moze zatwierdzac; agent nigdy nie dziedziczy tego prawa. */
  async canApprove(personId: string, caseRef: string): Promise<boolean> {
    const owner = await this.d.repo.getOwner(caseRef);
    if (owner !== personId) return false;
    const p = await this.d.people.get(personId);
    return p !== null && p.kind === 'human' && p.isActive;
  }

  async request(i: RequestInput): Promise<{ ok: true; handover: Handover } | Fail> {
    const parsed = RequestSchema.safeParse({
      caseRef: i.caseRef, toPerson: i.toPerson, reasonCode: i.reasonCode, context: i.context,
    });
    if (!parsed.success) {
      const f = parsed.error.issues[0];
      return this.fail('VALIDATION_FAILED', 'Niepoprawne dane przekazania sprawy', i.correlationId, f?.path.join('.') || 'input');
    }
    const owner = await this.d.repo.getOwner(i.caseRef);
    if (owner === null) return this.fail('NOT_FOUND', 'Sprawa nie ma wlasciciela', i.correlationId, 'caseRef');
    if (i.actor.personId !== owner && i.actor.role !== 'admin') {
      return this.fail('FORBIDDEN', 'Przekazac sprawe moze wlasciciel lub administrator', i.correlationId);
    }
    if (i.toPerson === owner) return this.fail('VALIDATION_FAILED', 'Odbiorca jest juz wlascicielem', i.correlationId, 'toPerson');
    const to = await this.d.people.get(i.toPerson);
    if (!to || !to.isActive) return this.fail('VALIDATION_FAILED', 'Odbiorca nie istnieje lub jest nieaktywny', i.correlationId, 'toPerson');
    if (await this.d.repo.findPending(i.caseRef)) {
      return this.fail('CONFLICT', 'Dla sprawy istnieje juz oczekujace przekazanie', i.correlationId);
    }
    const sources = parsed.data.context.taintSources;
    const taint: TaintLevel = deriveTaint(sources.map(classifyTaintSource));
    const ctx: HandoverContext = {
      auditEntryIds: parsed.data.context.auditEntryIds,
      piiRefs: parsed.data.context.piiRefs,
      ...(parsed.data.context.reasonPiiRef ? { reasonPiiRef: parsed.data.context.reasonPiiRef } : {}),
    };
    const h: Handover = {
      id: this.newId(), caseRef: i.caseRef, fromPerson: owner, toPerson: i.toPerson,
      reasonCode: i.reasonCode, context: ctx, taint, taintSources: sources, status: 'pending',
      requestedBy: i.actor.personId, decidedBy: null, createdAt: this.d.clock.now(), decidedAt: null,
    };
    await this.d.repo.insert(h);
    await this.audit(i.actor, 'handover.requested', h, i.correlationId, to.kind === 'agent' ? to.id : undefined);
    await this.d.notifier.notify(h.toPerson, { kind: 'info', channel: 'default', ref: h.id });
    return { ok: true, handover: h };
  }

  /** Czy aktor moze zdecydowac za odbiorce: odbiorca-czlowiek sam, odbiorca-agent przez administratora. */
  private async mayDecideAsRecipient(actor: Actor, h: Handover): Promise<boolean> {
    const to = await this.d.people.get(h.toPerson);
    if (!to) return false;
    if (to.kind === 'agent') {
      const a = await this.d.people.get(actor.personId);
      return actor.role === 'admin' && a?.kind === 'human';
    }
    return actor.personId === h.toPerson;
  }

  private async loadPending(i: DecideInput): Promise<{ h: Handover } | Fail> {
    const h = await this.d.repo.get(i.handoverId);
    if (!h) return this.fail('NOT_FOUND', 'Nie znaleziono przekazania', i.correlationId);
    if (h.status !== 'pending') return this.fail('CONFLICT', 'Przekazanie zostalo juz rozstrzygniete', i.correlationId);
    return { h };
  }

  async accept(i: DecideInput): Promise<{ ok: true; handover: Handover; inheritsApproval: boolean } | Fail> {
    const l = await this.loadPending(i);
    if ('ok' in l) return l;
    const { h } = l;
    if (!(await this.mayDecideAsRecipient(i.actor, h))) {
      return this.fail('FORBIDDEN', 'Przekazanie moze zaakceptowac tylko odbiorca', i.correlationId);
    }
    const at = this.d.clock.now();
    if (!(await this.d.repo.decide(h.id, 'accepted', i.actor.personId, at))) {
      return this.fail('CONFLICT', 'Przekazanie zostalo juz rozstrzygniete', i.correlationId);
    }
    await this.d.repo.setOwner(h.caseRef, h.toPerson, at);
    const done: Handover = { ...h, status: 'accepted', decidedBy: i.actor.personId, decidedAt: at };
    const to = await this.d.people.get(h.toPerson);
    await this.audit(i.actor, 'handover.accepted', done, i.correlationId, to?.kind === 'agent' ? to.id : undefined);
    await this.d.notifier.notify(h.fromPerson, { kind: 'info', channel: 'default', ref: h.id });
    return { ok: true, handover: done, inheritsApproval: to?.kind === 'human' };
  }

  async reject(i: DecideInput): Promise<{ ok: true; handover: Handover } | Fail> {
    const l = await this.loadPending(i);
    if ('ok' in l) return l;
    const { h } = l;
    if (!(await this.mayDecideAsRecipient(i.actor, h))) {
      return this.fail('FORBIDDEN', 'Przekazanie moze odrzucic tylko odbiorca', i.correlationId);
    }
    return this.close(i, h, 'rejected', 'handover.rejected', h.requestedBy);
  }

  async cancel(i: DecideInput): Promise<{ ok: true; handover: Handover } | Fail> {
    const l = await this.loadPending(i);
    if ('ok' in l) return l;
    const { h } = l;
    if (i.actor.personId !== h.requestedBy && i.actor.role !== 'admin') {
      return this.fail('FORBIDDEN', 'Przekazanie moze anulowac zleceniodawca lub administrator', i.correlationId);
    }
    return this.close(i, h, 'cancelled', 'handover.cancelled', h.toPerson);
  }

  private async close(
    i: DecideInput, h: Handover, status: 'rejected' | 'cancelled', action: string, notifyId: string,
  ): Promise<{ ok: true; handover: Handover } | Fail> {
    const at = this.d.clock.now();
    if (!(await this.d.repo.decide(h.id, status, i.actor.personId, at))) {
      return this.fail('CONFLICT', 'Przekazanie zostalo juz rozstrzygniete', i.correlationId);
    }
    const done: Handover = { ...h, status, decidedBy: i.actor.personId, decidedAt: at };
    await this.audit(i.actor, action, done, i.correlationId);
    await this.d.notifier.notify(notifyId, { kind: 'info', channel: 'default', ref: h.id });
    return { ok: true, handover: done };
  }

  /** Historia sprawy z audytu: tylko biezacy wlasciciel lub administrator. */
  async viewHistory(i: ViewInput): Promise<
    { ok: true; entries: HistoryEntry[]; context: { taint: TaintLevel; auditEntryIds: string[]; piiRefs: string[] } | null } | Fail
  > {
    const owner = await this.d.repo.getOwner(i.caseRef);
    if (owner === null) return this.fail('NOT_FOUND', 'Sprawa nie ma wlasciciela', i.correlationId, 'caseRef');
    if (i.actor.personId !== owner && i.actor.role !== 'admin') {
      return this.fail('FORBIDDEN', 'Historie sprawy widzi tylko jej wlasciciel', i.correlationId);
    }
    const entries = await this.d.history.list(i.caseRef);
    const accepted = (await this.d.repo.listForCase(i.caseRef))
      .filter((h) => h.status === 'accepted' && h.toPerson === owner)
      .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))[0];
    return {
      ok: true,
      entries,
      context: accepted
        ? { taint: accepted.taint, auditEntryIds: accepted.context.auditEntryIds, piiRefs: accepted.context.piiRefs }
        : null,
    };
  }

  private async audit(actor: Actor, action: string, h: Handover, cid: string, agentId?: string): Promise<void> {
    const a = await this.d.people.get(actor.personId);
    await this.d.audit.append({
      actor: { kind: a?.kind === 'agent' ? 'agent' : 'human', id: actor.personId },
      action,
      meta: {
        target_id: h.id, subject_id: h.caseRef, reason_code: h.reasonCode, result: h.status,
        correlation_id: cid, ...(agentId ? { agent_id: agentId } : {}),
      },
    });
  }
}
