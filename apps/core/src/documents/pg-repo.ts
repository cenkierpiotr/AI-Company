import type { AuditPool } from '../audit/pool.js';
import type {
  CorrespondenceEntry, DocStatus, DocumentRecord, DocumentRepo, DocumentVersion,
} from './repo.js';
import type { StepStatus, WorkflowStep } from './workflow.js';

// M5-T02: trwaly rejestr dokumentow (tabele z migracji 0131). Zapisy wielotabelowe w jednej transakcji.

const DOC_COLS = `id, number, doc_type, title, classification, status, owner_person_id, org_unit_id,
  current_version_id, retention_class, created_at`;
const VER_COLS = `id, document_id, version_num, file_path, checksum_sha256, signed_by_person_id,
  signature_blob_key, created_by_actor, created_at`;
const STEP_COLS = 'step_no, required_role, is_accountable, status, decided_by_person_id, decided_at, comment';
const CORR_COLS = 'id, direction, document_id, counterparty_ref, received_or_sent_at, number';

const Q_INS_DOC = `INSERT INTO documents (id, number, doc_type, title, classification, status, owner_person_id,
  org_unit_id, current_version_id, retention_class, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`;
const Q_INS_VER = `INSERT INTO document_versions (id, document_id, version_num, file_path, checksum_sha256,
  signed_by_person_id, signature_blob_key, created_by_actor, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`;
const Q_INS_STEP = `INSERT INTO document_workflows (document_id, step_no, required_role, is_accountable, status,
  decided_by_person_id, decided_at, comment) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`;
const Q_DEL_STEPS = 'DELETE FROM document_workflows WHERE document_id = $1';
const Q_GET_DOC = `SELECT ${DOC_COLS} FROM documents WHERE id = $1`;
const Q_LIST_DOCS = `SELECT ${DOC_COLS} FROM documents ORDER BY created_at, id`;
const Q_LIST_DOCS_STATUS = `SELECT ${DOC_COLS} FROM documents WHERE status = $1 ORDER BY created_at, id`;
const Q_SET_CURRENT = 'UPDATE documents SET current_version_id = $2, updated_at = now() WHERE id = $1';
const Q_LIST_VER = `SELECT ${VER_COLS} FROM document_versions WHERE document_id = $1 ORDER BY version_num`;
const Q_GET_VER = `SELECT ${VER_COLS} FROM document_versions WHERE id = $1`;
const Q_SIGN = `UPDATE document_versions SET signed_by_person_id = $2, signature_blob_key = $3
  WHERE id = $1 AND signed_by_person_id IS NULL AND signature_blob_key IS NULL RETURNING id`;
const Q_SET_STATUS = 'UPDATE documents SET status = $2, updated_at = now() WHERE id = $1';
const Q_LIST_STEPS = `SELECT ${STEP_COLS} FROM document_workflows WHERE document_id = $1 ORDER BY step_no`;
const Q_INS_CORR = `INSERT INTO correspondence_register (id, direction, document_id, counterparty_ref,
  received_or_sent_at, number) VALUES ($1,$2,$3,$4,$5,$6)`;
const Q_LIST_CORR = `SELECT ${CORR_COLS} FROM correspondence_register WHERE document_id = $1 ORDER BY received_or_sent_at, id`;

type Row = Record<string, unknown>;
type Q = (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
const nullable = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const date = (v: unknown): Date => (v instanceof Date ? v : new Date(String(v)));

function docFromRow(r: Row): DocumentRecord {
  return {
    id: String(r['id']),
    number: String(r['number']),
    docType: String(r['doc_type']),
    title: String(r['title']),
    classification: r['classification'] as DocumentRecord['classification'],
    status: r['status'] as DocStatus,
    ownerPersonId: String(r['owner_person_id']),
    orgUnitId: nullable(r['org_unit_id']),
    currentVersionId: nullable(r['current_version_id']),
    retentionClass: String(r['retention_class']),
    createdAt: date(r['created_at']),
  };
}

function verFromRow(r: Row): DocumentVersion {
  return {
    id: String(r['id']),
    documentId: String(r['document_id']),
    versionNum: Number(r['version_num']),
    filePath: String(r['file_path']),
    checksumSha256: String(r['checksum_sha256']),
    signedByPersonId: nullable(r['signed_by_person_id']),
    signatureBlobKey: nullable(r['signature_blob_key']),
    createdByActor: String(r['created_by_actor']),
    createdAt: date(r['created_at']),
  };
}

function stepFromRow(r: Row): WorkflowStep {
  return {
    stepNo: Number(r['step_no']),
    requiredRole: String(r['required_role']),
    isAccountable: Boolean(r['is_accountable']),
    status: r['status'] as StepStatus,
    decidedByPersonId: nullable(r['decided_by_person_id']),
    decidedAt: r['decided_at'] === null || r['decided_at'] === undefined ? null : date(r['decided_at']),
    comment: nullable(r['comment']),
  };
}

function corrFromRow(r: Row): CorrespondenceEntry {
  return {
    id: String(r['id']),
    direction: r['direction'] as 'in' | 'out',
    documentId: String(r['document_id']),
    counterpartyRef: String(r['counterparty_ref']),
    receivedOrSentAt: date(r['received_or_sent_at']),
    number: String(r['number']),
  };
}

const verParams = (v: DocumentVersion): unknown[] => [
  v.id, v.documentId, v.versionNum, v.filePath, v.checksumSha256, v.signedByPersonId, v.signatureBlobKey,
  v.createdByActor, v.createdAt,
];
const stepParams = (documentId: string, s: WorkflowStep): unknown[] => [
  documentId, s.stepNo, s.requiredRole, s.isAccountable, s.status, s.decidedByPersonId, s.decidedAt, s.comment,
];

export class PgDocumentRepo implements DocumentRepo {
  constructor(private readonly pool: AuditPool) {}

  private async tx(fn: (q: Q) => Promise<void>): Promise<void> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await fn((t, p) => c.query(t, p));
      await c.query('COMMIT');
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }

  async insertDocument(d: DocumentRecord, v: DocumentVersion, steps: WorkflowStep[]): Promise<void> {
    await this.tx(async (q) => {
      // documents.current_version_id jest DEFERRABLE INITIALLY DEFERRED: dokument i wersja w jednej transakcji.
      await q(Q_INS_DOC, [
        d.id, d.number, d.docType, d.title, d.classification, d.status, d.ownerPersonId, d.orgUnitId, v.id,
        d.retentionClass, d.createdAt,
      ]);
      await q(Q_INS_VER, verParams(v));
      for (const s of steps) await q(Q_INS_STEP, stepParams(d.id, s));
    });
  }

  async getDocument(id: string): Promise<DocumentRecord | null> {
    const { rows } = await this.pool.query(Q_GET_DOC, [id]);
    return rows[0] ? docFromRow(rows[0] as Row) : null;
  }

  async listDocuments(status?: DocStatus): Promise<DocumentRecord[]> {
    const { rows } = status ? await this.pool.query(Q_LIST_DOCS_STATUS, [status]) : await this.pool.query(Q_LIST_DOCS);
    return rows.map((r) => docFromRow(r as Row));
  }

  async appendVersion(v: DocumentVersion): Promise<void> {
    await this.tx(async (q) => {
      await q(Q_INS_VER, verParams(v));
      await q(Q_SET_CURRENT, [v.documentId, v.id]);
    });
  }

  async listVersions(documentId: string): Promise<DocumentVersion[]> {
    const { rows } = await this.pool.query(Q_LIST_VER, [documentId]);
    return rows.map((r) => verFromRow(r as Row));
  }

  async getVersion(versionId: string): Promise<DocumentVersion | null> {
    const { rows } = await this.pool.query(Q_GET_VER, [versionId]);
    return rows[0] ? verFromRow(rows[0] as Row) : null;
  }

  async signVersion(versionId: string, personId: string, signatureBlobKey: string): Promise<boolean> {
    const { rows } = await this.pool.query(Q_SIGN, [versionId, personId, signatureBlobKey]);
    return rows.length > 0;
  }

  async setStatus(id: string, status: DocStatus): Promise<void> {
    await this.pool.query(Q_SET_STATUS, [id, status]);
  }

  async listSteps(documentId: string): Promise<WorkflowStep[]> {
    const { rows } = await this.pool.query(Q_LIST_STEPS, [documentId]);
    return rows.map((r) => stepFromRow(r as Row));
  }

  async saveSteps(documentId: string, steps: WorkflowStep[]): Promise<void> {
    await this.tx(async (q) => {
      await q(Q_DEL_STEPS, [documentId]);
      for (const s of steps) await q(Q_INS_STEP, stepParams(documentId, s));
    });
  }

  async insertCorrespondence(c: CorrespondenceEntry): Promise<void> {
    await this.pool.query(Q_INS_CORR, [c.id, c.direction, c.documentId, c.counterpartyRef, c.receivedOrSentAt, c.number]);
  }

  async listCorrespondence(documentId: string): Promise<CorrespondenceEntry[]> {
    const { rows } = await this.pool.query(Q_LIST_CORR, [documentId]);
    return rows.map((r) => corrFromRow(r as Row));
  }
}
