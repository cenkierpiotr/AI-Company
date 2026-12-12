import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import type { DocumentRecord, DocumentRepo } from '../documents/repo.js';
import { isAllowed, type AclEntry, type AclSubject, type Permission, type SubjectType } from './filter.js';

// M5-T07: dostep do dokumentow. Brak uprawnienia i brak dokumentu daja ten sam wynik (NOT_FOUND),
// zeby odpowiedz nie zdradzala istnienia niedostepnych dokumentow.

export interface AclStore {
  list(documentId: string): Promise<AclEntry[]>;
  grant(documentId: string, entry: AclEntry, grantedBy: string): Promise<void>;
  revoke(documentId: string, entry: AclEntry): Promise<void>;
}

const same = (a: AclEntry, b: AclEntry): boolean =>
  a.subjectType === b.subjectType && a.subjectId === b.subjectId && a.permission === b.permission;

export class InMemoryAclStore implements AclStore {
  private readonly rows = new Map<string, AclEntry[]>();
  async list(documentId: string): Promise<AclEntry[]> {
    return (this.rows.get(documentId) ?? []).map((e) => ({ ...e }));
  }
  async grant(documentId: string, entry: AclEntry): Promise<void> {
    const cur = this.rows.get(documentId) ?? [];
    if (!cur.some((e) => same(e, entry))) cur.push({ ...entry });
    this.rows.set(documentId, cur);
  }
  async revoke(documentId: string, entry: AclEntry): Promise<void> {
    this.rows.set(documentId, (this.rows.get(documentId) ?? []).filter((e) => !same(e, entry)));
  }
}

const SENSITIVE = new Set(['confidential', 'restricted']);
export const isSensitive = (d: Pick<DocumentRecord, 'classification'>): boolean => SENSITIVE.has(d.classification);

export type Fail = { ok: false; error: ActionableError };

export class DocumentAccess {
  constructor(private readonly d: { repo: DocumentRepo; acl: AclStore; audit: AuditSink }) {}

  private notFound(cid: string): Fail {
    return { ok: false, error: createError({ code: 'NOT_FOUND', message: 'Nie znaleziono dokumentu', correlation_id: cid }) };
  }

  /** Czy podmiot ma uprawnienie; wlasciciel dokumentu ma zawsze. */
  async can(subject: AclSubject, doc: DocumentRecord, need: Permission): Promise<boolean> {
    if (doc.ownerPersonId === subject.personId) return true;
    return isAllowed(await this.d.acl.list(doc.id), subject, need);
  }

  /** Odczyt dokumentu z ACL; odczyt wrazliwego dokumentu trafia do audytu (tylko identyfikatory). */
  async read(subject: AclSubject, documentId: string, cid: string): Promise<{ ok: true; document: DocumentRecord } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc || !(await this.can(subject, doc, 'read'))) return this.notFound(cid);
    if (isSensitive(doc)) {
      await this.d.audit.append({
        actor: { kind: subject.kind, id: subject.personId },
        action: 'document.read_sensitive',
        meta: { target_id: doc.id, classification: doc.classification, correlation_id: cid, result: 'ok' },
      });
    }
    return { ok: true, document: doc };
  }

  /** Lista dokumentow widocznych dla podmiotu; niedostepne nie istnieja w wyniku ani w `total`. */
  async list(subject: AclSubject): Promise<{ documents: DocumentRecord[]; total: number }> {
    const all = await this.d.repo.listDocuments();
    const visible: DocumentRecord[] = [];
    for (const doc of all) if (await this.can(subject, doc, 'read')) visible.push(doc);
    return { documents: visible, total: visible.length };
  }

  /** Nadawanie dostepu: tylko czlowiek z uprawnieniem write (wlasciciel lub wpis ACL). */
  async grant(
    actor: AclSubject, documentId: string, subjectType: SubjectType, subjectId: string, permission: Permission, cid: string,
  ): Promise<{ ok: true } | Fail> {
    const doc = await this.d.repo.getDocument(documentId);
    if (!doc || !(await this.can(actor, doc, 'write'))) return this.notFound(cid);
    if (actor.kind !== 'human') {
      return { ok: false, error: createError({ code: 'FORBIDDEN', message: 'Uprawnienia nadaje czlowiek', correlation_id: cid }) };
    }
    await this.d.acl.grant(documentId, { subjectType, subjectId, permission }, actor.personId);
    await this.d.audit.append({
      actor: { kind: 'human', id: actor.personId },
      action: 'document.acl_granted',
      meta: { target_id: documentId, subject_type: subjectType, subject_id: subjectId, permission, correlation_id: cid, result: 'ok' },
    });
    return { ok: true };
  }
}
