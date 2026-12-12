import { randomUUID } from 'node:crypto';
import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import { formatDocumentNumber, DOC_TYPE_RE, type NumberAllocator } from './numbering.js';
import type {
  Classification, CorrespondenceEntry, DocStatus, DocumentRecord, DocumentRepo, DocumentVersion,
} from './repo.js';
import {
  currentStep, decideStep, initialSteps, validateWorkflowSpec,
  type Decision, type WorkflowStep, type WorkflowStepSpec,
} from './workflow.js';

// M5-T02: serwis obiegu dokumentow. Kazda zmiana statusu = wpis w audit_log (tylko identyfikatory i kody)
// oraz zdarzenie evt.document.* przez outbox (koperta bez PII i bez tytulu).

export interface EventPublisher {
  publish(subject: string, payload: Record<string, unknown>): Promise<void>;
}

export interface PersonRow {
  id: string;
  kind: 'human' | 'agent';
  isActive: boolean;
}

export interface PeopleLookup {
  get(id: string): Promise<PersonRow | null>;
}

export interface DocumentDeps {
  repo: DocumentRepo;
  numbers: NumberAllocator;
  people: PeopleLookup;
  audit: AuditSink;
  events: EventPublisher;
  clock: Clock;
  newId?: () => string;
}

export interface Actor {
  personId: string;
  role: string;
}

export type Fail = { ok: false; error: ActionableError };

export interface FileRef {
  filePath: string;
  checksumSha256: string;
}

export interface CreateInput {
  actor: Actor;
  docType: string;
  title: string;
  classification: Classification;
  orgUnitId: string | null;
  retentionClass: string;
  file: FileRef;
  steps: WorkflowStepSpec[];
  correlationId: string;
}

export interface VersionDiff {
  from: number;
  to: number;
  changed: Array<'file_path' | 'checksum_sha256' | 'created_by_actor' | 'signature'>;
}

const SHA = /^[0-9a-f]{64}$/;

/** Lista roznic metadanych miedzy kolejnymi wersjami (bez tresci plikow). */
export function diffVersions(versions: DocumentVersion[]): VersionDiff[] {
  const sorted = [...versions].sort((a, b) => a.versionNum - b.versionNum);
  const out: VersionDiff[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!, b = sorted[i]!;
    const changed: VersionDiff['changed'] = [];
    if (a.filePath !== b.filePath) changed.push('file_path');
    if (a.checksumSha256 !== b.checksumSha256) changed.push('checksum_sha256');
    if (a.createdByActor !== b.createdByActor) changed.push('created_by_actor');
    if (a.signedByPersonId !== b.signedByPersonId) changed.push('signature');
    out.push({ from: a.versionNum, to: b.versionNum, changed });
  }
  return out;
}

export class DocumentService {
  private readonly newId: () => string;
  constructor(private readonly d: DocumentDeps) {
    this.newId = d.newId ?? randomUUID;
  }

  private fail(code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT', message: string, cid: string, field?: string): Fail {
    return {
      ok: false,
      error: createError({
        code, message, correlation_id: cid,
        ...(field ? { field_errors: [{ field, message }] } : {}),
      }),
    };
  }

  private async human(actor: Actor): Promise<PersonRow | null> {
    const p = await this.d.people.get(actor.personId);
    return p && p.kind === 'human' && p.isActive ? p : null;
  }

  private async record(actor: Actor, action: string, doc: DocumentRecord, cid: string, extra: Record<string, unknown> = {}): Promise<void> {
    const p = await this.d.people.get(actor.personId);
    await this.d.audit.append({
      actor: { kind: p?.kind === 'agent' ? 'agent' : 'human', id: actor.personId },
      action,
      meta: { target_id: doc.id, to_state: doc.status, correlation_id: cid, result: 'ok', ...extra },
    });
    await this.d.events.publish(`evt.${action}`, {
      document_id: doc.id, number: doc.number, status: doc.status, actor_id: actor.personId, correlation_id: cid,
    });
  }

  /** Tworzy dokument w statusie draft z wersja 1 i zaplanowanym obiegiem. Agent moze tworzyc szkice. */
  async create(i: CreateInput): Promise<{ ok: true; document: DocumentRecord } | Fail> {
    if (!DOC_TYPE_RE.test(i.docType)) return this.fail('VALIDATION_FAILED', 'Niepoprawny typ dokumentu', i.correlationId, 'docType');
    if (i.title.length < 1 || i.title.length > 300) return this.fail('VALIDATION_FAILED', 'Tytul ma miec 1-300 znakow', i.correlationId, 'title');
    if (!SHA.test(i.file.checksumSha256)) return this.fail('VALIDATION_FAILED', 'Skrot SHA-256 musi miec 64 znaki hex', i.correlationId, 'file.checksumSha256');
    const spec = validateWorkflowSpec(i.steps);
    if (!spec.ok) return { ok: false, error: { ...spec.error, correlation_id: i.correlationId } };
    const owner = await this.human(i.actor);
    if (!owner) return this.fail('FORBIDDEN', 'Wlascicielem dokumentu jest aktywny czlowiek', i.correlationId, 'actor');
    const now = this.d.clock.now();
    const number = await this.d.numbers.next(i.docType, now.getUTCFullYear());
    const id = this.newId();
    const versionId = this.newId();
    const doc: DocumentRecord = {
      id, number, docType: i.docType, title: i.title, classification: i.classification, status: 'draft',
      ownerPersonId: owner.id, orgUnitId: i.orgUnitId, currentVersionId: versionId,
      retentionClass: i.retentionClass, createdAt: now,
    };
    const v: DocumentVersion = {
      id: versionId, documentId: id, versionNum: 1, filePath: i.file.filePath, checksumSha256: i.file.checksumSha256,
      signedByPersonId: null, signatureBlobKey: null, createdByActor: i.actor.personId, createdAt: now,
    };
    await this.d.repo.insertDocument(doc, v, initialSteps(i.steps));
    await this.record(i.actor, 'document.created', doc, i.correlationId);
    return { ok: true, document: doc };
  }

  /** Nowa wersja dozwolona tylko w draft (zatwierdzona tresc jest niezmienna). */
  async addVersion(actor: Actor, documentId: string, file: FileRef, cid: string): Promise<{ ok: true; version: DocumentVersion } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (doc.status !== 'draft') return this.fail('CONFLICT', 'Nowa wersja mozliwa tylko w statusie draft', cid);
    if (!SHA.test(file.checksumSha256)) return this.fail('VALIDATION_FAILED', 'Skrot SHA-256 musi miec 64 znaki hex', cid, 'file.checksumSha256');
    const versions = await this.d.repo.listVersions(documentId);
    const v: DocumentVersion = {
      id: this.newId(), documentId, versionNum: (versions[versions.length - 1]?.versionNum ?? 0) + 1,
      filePath: file.filePath, checksumSha256: file.checksumSha256, signedByPersonId: null, signatureBlobKey: null,
      createdByActor: actor.personId, createdAt: this.d.clock.now(),
    };
    await this.d.repo.appendVersion(v);
    await this.record(actor, 'document.version_added', doc, cid, { count: v.versionNum });
    return { ok: true, version: v };
  }

  /** draft -> in_review. Zlozyc do przegladu moze tylko wlasciciel (czlowiek). */
  async submit(actor: Actor, documentId: string, cid: string): Promise<{ ok: true; document: DocumentRecord } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (doc.status !== 'draft') return this.fail('CONFLICT', 'Do przegladu mozna zlozyc tylko draft', cid);
    if (doc.ownerPersonId !== actor.personId || !(await this.human(actor))) {
      return this.fail('FORBIDDEN', 'Do przegladu sklada wlasciciel dokumentu (czlowiek)', cid);
    }
    await this.d.repo.setStatus(documentId, 'in_review');
    const next = { ...doc, status: 'in_review' as DocStatus };
    await this.record(actor, 'document.submitted', next, cid, { from_state: 'draft' });
    return { ok: true, document: next };
  }

  /** Decyzja w biezacym kroku. Ostatnie zatwierdzenie (Accountable) daje approved; odrzucenie wraca do draft. */
  async decide(
    actor: Actor, documentId: string, stepNo: number, decision: Decision, comment: string | null, cid: string,
  ): Promise<{ ok: true; document: DocumentRecord; step: WorkflowStep } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (doc.status !== 'in_review') return this.fail('CONFLICT', 'Decyzje mozliwe tylko w statusie in_review', cid);
    const person = await this.d.people.get(actor.personId);
    const steps = await this.d.repo.listSteps(documentId);
    const res = decideStep(
      steps, stepNo,
      { personId: actor.personId, kind: person?.kind ?? 'agent', isActive: person?.isActive ?? false, role: actor.role },
      decision, this.d.clock.now(), comment, cid,
    );
    if (!res.ok) {
      await this.d.audit.append({
        actor: { kind: person?.kind === 'agent' ? 'agent' : 'human', id: actor.personId },
        action: 'document.decision_denied',
        meta: { target_id: doc.id, correlation_id: cid, result: 'denied', reason_code: res.error.code },
      });
      return { ok: false, error: res.error };
    }
    await this.d.repo.saveSteps(documentId, steps.map((s) => (s.stepNo === stepNo ? res.step : s)));
    const status: DocStatus = res.outcome === 'approved' ? 'approved' : res.outcome === 'rejected' ? 'draft' : 'in_review';
    if (status !== doc.status) await this.d.repo.setStatus(documentId, status);
    if (res.outcome === 'rejected') {
      // Po odrzuceniu obieg zaczyna sie od nowa przy kolejnym zlozeniu do przegladu.
      await this.d.repo.saveSteps(documentId, steps.map((s) => ({ ...s, status: 'pending', decidedByPersonId: null, decidedAt: null, comment: null })));
    }
    const next = { ...doc, status };
    const action = res.outcome === 'approved' ? 'document.approved' : res.outcome === 'rejected' ? 'document.rejected' : 'document.step_approved';
    await this.record(actor, action, next, cid, { from_state: doc.status, count: stepNo });
    return { ok: true, document: next, step: res.step };
  }

  /** approved -> archived; tylko czlowiek. */
  async archive(actor: Actor, documentId: string, cid: string): Promise<{ ok: true; document: DocumentRecord } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (!(await this.human(actor))) return this.fail('FORBIDDEN', 'Archiwizuje wylacznie czlowiek', cid);
    if (doc.status !== 'approved') return this.fail('CONFLICT', 'Archiwizowac mozna tylko zatwierdzony dokument', cid);
    await this.d.repo.setStatus(documentId, 'archived');
    const next = { ...doc, status: 'archived' as DocStatus };
    await this.record(actor, 'document.archived', next, cid, { from_state: 'approved' });
    return { ok: true, document: next };
  }

  /** Rejestr korespondencji: pismo przychodzace/wychodzace to dokument z wlasnym numerem PIS. */
  async registerCorrespondence(
    actor: Actor, documentId: string, direction: 'in' | 'out', counterpartyRef: string, at: Date, cid: string,
  ): Promise<{ ok: true; entry: CorrespondenceEntry } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc) return this.fail('NOT_FOUND', 'Nie znaleziono dokumentu', cid);
    if (!/^[A-Za-z0-9_.:-]{1,120}$/.test(counterpartyRef)) return this.fail('VALIDATION_FAILED', 'counterpartyRef to identyfikator, nie dane osobowe', cid, 'counterpartyRef');
    const number = await this.d.numbers.next(direction === 'in' ? 'PIS-IN' : 'PIS-OUT', at.getUTCFullYear());
    const entry: CorrespondenceEntry = { id: this.newId(), direction, documentId, counterpartyRef, receivedOrSentAt: at, number };
    await this.d.repo.insertCorrespondence(entry);
    await this.record(actor, 'document.correspondence_registered', doc, cid, { kind: direction });
    return { ok: true, entry };
  }

  /** Pelna historia wersji z lista roznic metadanych. */
  async history(documentId: string): Promise<{ versions: DocumentVersion[]; diffs: VersionDiff[] } | null> {
    if (!(await this.d.repo.getDocument(documentId))) return null;
    const versions = await this.d.repo.listVersions(documentId);
    return { versions, diffs: diffVersions(versions) };
  }

  pendingStep(steps: WorkflowStep[]): WorkflowStep | null {
    return currentStep(steps);
  }
}

export { formatDocumentNumber };
