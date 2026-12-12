import type { WorkflowStep } from './workflow.js';

// M5-T02: model i magazyn rejestru dokumentow. Bez PII: tytul to opis techniczny, tresc pliku w BlobStore.

export type DocStatus = 'draft' | 'in_review' | 'approved' | 'archived';
export type Classification = 'public' | 'internal' | 'confidential' | 'restricted';

export interface DocumentRecord {
  id: string;
  number: string;
  docType: string;
  title: string;
  classification: Classification;
  status: DocStatus;
  ownerPersonId: string;
  orgUnitId: string | null;
  currentVersionId: string | null;
  retentionClass: string;
  createdAt: Date;
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  versionNum: number;
  filePath: string;
  checksumSha256: string;
  signedByPersonId: string | null;
  signatureBlobKey: string | null;
  createdByActor: string;
  createdAt: Date;
}

export interface CorrespondenceEntry {
  id: string;
  direction: 'in' | 'out';
  documentId: string;
  counterpartyRef: string;
  receivedOrSentAt: Date;
  number: string;
}

export interface DocumentRepo {
  insertDocument(d: DocumentRecord, v: DocumentVersion, steps: WorkflowStep[]): Promise<void>;
  getDocument(id: string): Promise<DocumentRecord | null>;
  listDocuments(status?: DocStatus): Promise<DocumentRecord[]>;
  /** Dopisuje wersje i ustawia current_version_id; wersje nigdy nie sa zmieniane ani usuwane. */
  appendVersion(v: DocumentVersion): Promise<void>;
  listVersions(documentId: string): Promise<DocumentVersion[]>;
  getVersion(versionId: string): Promise<DocumentVersion | null>;
  /** Jednorazowe wypelnienie podpisu; false gdy wersja juz podpisana lub nie istnieje. */
  signVersion(versionId: string, personId: string, signatureBlobKey: string): Promise<boolean>;
  setStatus(id: string, status: DocStatus): Promise<void>;
  listSteps(documentId: string): Promise<WorkflowStep[]>;
  saveSteps(documentId: string, steps: WorkflowStep[]): Promise<void>;
  insertCorrespondence(c: CorrespondenceEntry): Promise<void>;
  listCorrespondence(documentId: string): Promise<CorrespondenceEntry[]>;
}

export class InMemoryDocumentRepo implements DocumentRepo {
  private readonly docs = new Map<string, DocumentRecord>();
  private readonly versions = new Map<string, DocumentVersion[]>();
  private readonly steps = new Map<string, WorkflowStep[]>();
  private readonly corr: CorrespondenceEntry[] = [];

  async insertDocument(d: DocumentRecord, v: DocumentVersion, steps: WorkflowStep[]): Promise<void> {
    for (const x of this.docs.values()) if (x.number === d.number) throw new Error('Numer dokumentu musi byc unikalny.');
    this.docs.set(d.id, { ...d, currentVersionId: v.id });
    this.versions.set(d.id, [{ ...v }]);
    this.steps.set(d.id, steps.map((s) => ({ ...s })));
  }
  async getDocument(id: string): Promise<DocumentRecord | null> {
    const d = this.docs.get(id);
    return d ? { ...d } : null;
  }
  async listDocuments(status?: DocStatus): Promise<DocumentRecord[]> {
    return [...this.docs.values()].filter((d) => !status || d.status === status).map((d) => ({ ...d }));
  }
  async appendVersion(v: DocumentVersion): Promise<void> {
    const list = this.versions.get(v.documentId);
    const d = this.docs.get(v.documentId);
    if (!list || !d) throw new Error('Brak dokumentu.');
    if (list.some((x) => x.versionNum === v.versionNum)) throw new Error('Numer wersji musi byc unikalny w dokumencie.');
    list.push({ ...v });
    this.docs.set(d.id, { ...d, currentVersionId: v.id });
  }
  async listVersions(documentId: string): Promise<DocumentVersion[]> {
    return [...(this.versions.get(documentId) ?? [])].sort((a, b) => a.versionNum - b.versionNum).map((v) => ({ ...v }));
  }
  async getVersion(versionId: string): Promise<DocumentVersion | null> {
    for (const list of this.versions.values()) {
      const v = list.find((x) => x.id === versionId);
      if (v) return { ...v };
    }
    return null;
  }
  async signVersion(versionId: string, personId: string, signatureBlobKey: string): Promise<boolean> {
    for (const list of this.versions.values()) {
      const i = list.findIndex((v) => v.id === versionId);
      if (i < 0) continue;
      const v = list[i]!;
      if (v.signedByPersonId !== null || v.signatureBlobKey !== null) return false;
      list[i] = { ...v, signedByPersonId: personId, signatureBlobKey };
      return true;
    }
    return false;
  }
  async setStatus(id: string, status: DocStatus): Promise<void> {
    const d = this.docs.get(id);
    if (d) this.docs.set(id, { ...d, status });
  }
  async listSteps(documentId: string): Promise<WorkflowStep[]> {
    return (this.steps.get(documentId) ?? []).map((s) => ({ ...s }));
  }
  async saveSteps(documentId: string, steps: WorkflowStep[]): Promise<void> {
    this.steps.set(documentId, steps.map((s) => ({ ...s })));
  }
  async insertCorrespondence(c: CorrespondenceEntry): Promise<void> {
    if (this.corr.some((x) => x.number === c.number)) throw new Error('Numer pisma musi byc unikalny.');
    this.corr.push({ ...c });
  }
  async listCorrespondence(documentId: string): Promise<CorrespondenceEntry[]> {
    return this.corr.filter((c) => c.documentId === documentId).map((c) => ({ ...c }));
  }
}
