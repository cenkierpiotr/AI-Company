import { describe, expect, it } from 'vitest';
import { PgDocumentRepo } from '../../src/documents/pg-repo.js';
import type { DocumentRecord, DocumentVersion } from '../../src/documents/repo.js';
import type { WorkflowStep } from '../../src/documents/workflow.js';
import { OWNER, CEO, SHA_A } from './fixtures.js';
import { RecordingPool } from './recording-pool.js';

const at = new Date('2026-12-01T10:00:00Z');
const doc: DocumentRecord = {
  id: 'd1', number: 'POL/2026/1', docType: 'POL', title: 'Polityka', classification: 'internal', status: 'draft',
  ownerPersonId: OWNER, orgUnitId: null, currentVersionId: null, retentionClass: 'ISO15489.5y', createdAt: at,
};
const ver: DocumentVersion = {
  id: 'v1', documentId: 'd1', versionNum: 1, filePath: 'blob/a', checksumSha256: SHA_A, signedByPersonId: null,
  signatureBlobKey: null, createdByActor: 'person:x', createdAt: at,
};
const step = (n: number): WorkflowStep => ({
  stepNo: n, requiredRole: 'ceo', isAccountable: n === 2, status: 'pending', decidedByPersonId: null, decidedAt: null, comment: null,
});

describe('PgDocumentRepo (atrapa puli)', () => {
  it('insertDocument: dokument, wersja i kroki w jednej transakcji, current_version_id = wersja', async () => {
    const pool = new RecordingPool();
    await new PgDocumentRepo(pool).insertDocument(doc, ver, [step(1), step(2)]);
    const t = pool.texts();
    expect(t[0]).toBe('BEGIN');
    expect(t[1]).toContain('INSERT INTO documents');
    expect(t[2]).toContain('INSERT INTO document_versions');
    expect(t.filter((x) => x.includes('INSERT INTO document_workflows'))).toHaveLength(2);
    expect(t[t.length - 1]).toBe('COMMIT');
    expect(pool.calls.every((c) => c.tx)).toBe(true);
    expect(pool.calls[1]!.params[8]).toBe('v1');
    expect(pool.released).toBe(1);
  });

  it('insertDocument: blad wykonuje ROLLBACK i zwalnia klienta', async () => {
    const pool = new RecordingPool();
    pool.failOn = 'INSERT INTO document_versions';
    await expect(new PgDocumentRepo(pool).insertDocument(doc, ver, [])).rejects.toThrow('boom');
    expect(pool.texts().at(-1)).toBe('ROLLBACK');
    expect(pool.texts()).not.toContain('COMMIT');
    expect(pool.released).toBe(1);
  });

  it('appendVersion: INSERT wersji i przestawienie current_version_id w transakcji', async () => {
    const pool = new RecordingPool();
    await new PgDocumentRepo(pool).appendVersion({ ...ver, id: 'v2', versionNum: 2 });
    expect(pool.texts().map((x) => x.split(' ')[0])).toEqual(['BEGIN', 'INSERT', 'UPDATE', 'COMMIT']);
    expect(pool.calls[2]!.params).toEqual(['d1', 'v2']);
  });

  it('getDocument mapuje wiersz i zwraca null gdy brak', async () => {
    const row = {
      id: 'd1', number: 'POL/2026/1', doc_type: 'POL', title: 'T', classification: 'internal', status: 'draft',
      owner_person_id: OWNER, org_unit_id: null, current_version_id: 'v1', retention_class: 'r', created_at: at,
    };
    const repo = new PgDocumentRepo(new RecordingPool(() => [row]));
    expect(await repo.getDocument('d1')).toMatchObject({ id: 'd1', docType: 'POL', orgUnitId: null, currentVersionId: 'v1', createdAt: at });
    expect(await new PgDocumentRepo(new RecordingPool()).getDocument('x')).toBeNull();
  });

  it('listDocuments filtruje po statusie tylko gdy podany', async () => {
    const pool = new RecordingPool();
    const repo = new PgDocumentRepo(pool);
    await repo.listDocuments();
    await repo.listDocuments('approved');
    expect(pool.calls[0]!.params).toEqual([]);
    expect(pool.texts()[1]).toContain('WHERE status = $1');
    expect(pool.calls[1]!.params).toEqual(['approved']);
  });

  it('signVersion: true tylko gdy UPDATE zwrocil wiersz (jednorazowy podpis)', async () => {
    expect(await new PgDocumentRepo(new RecordingPool(() => [{ id: 'v1' }])).signVersion('v1', CEO, 'sig/1')).toBe(true);
    expect(await new PgDocumentRepo(new RecordingPool(() => [])).signVersion('v1', CEO, 'sig/1')).toBe(false);
    const pool = new RecordingPool();
    await new PgDocumentRepo(pool).signVersion('v1', CEO, 'sig/1');
    expect(pool.texts()[0]).toContain('signed_by_person_id IS NULL AND signature_blob_key IS NULL');
  });

  it('listVersions i listSteps mapuja typy', async () => {
    const vrow = {
      id: 'v1', document_id: 'd1', version_num: '1', file_path: 'p', checksum_sha256: SHA_A, signed_by_person_id: null,
      signature_blob_key: null, created_by_actor: 'a', created_at: at.toISOString(),
    };
    const srow = {
      step_no: '2', required_role: 'ceo', is_accountable: true, status: 'approved', decided_by_person_id: CEO,
      decided_at: at, comment: null,
    };
    const repo = new PgDocumentRepo(new RecordingPool((t) => (t.includes('FROM document_versions') ? [vrow] : [srow])));
    const [v] = await repo.listVersions('d1');
    expect(v).toMatchObject({ versionNum: 1, signedByPersonId: null });
    expect(v!.createdAt).toEqual(at);
    const [s] = await repo.listSteps('d1');
    expect(s).toMatchObject({ stepNo: 2, isAccountable: true, status: 'approved', decidedByPersonId: CEO, comment: null });
  });

  it('saveSteps: DELETE i INSERT-y krokow w jednej transakcji', async () => {
    const pool = new RecordingPool();
    await new PgDocumentRepo(pool).saveSteps('d1', [step(1), step(2)]);
    expect(pool.texts().map((x) => x.split(' ')[0])).toEqual(['BEGIN', 'DELETE', 'INSERT', 'INSERT', 'COMMIT']);
  });

  it('setStatus i korespondencja', async () => {
    const entry = { id: 'c1', direction: 'in' as const, documentId: 'd1', counterpartyRef: 'cp:1', receivedOrSentAt: at, number: 'PIS/2026/1' };
    const pool = new RecordingPool(() => [
      { id: 'c1', direction: 'in', document_id: 'd1', counterparty_ref: 'cp:1', received_or_sent_at: at, number: 'PIS/2026/1' },
    ]);
    const repo = new PgDocumentRepo(pool);
    await repo.setStatus('d1', 'archived');
    expect(pool.calls[0]!.params).toEqual(['d1', 'archived']);
    await repo.insertCorrespondence(entry);
    expect(await repo.listCorrespondence('d1')).toEqual([entry]);
  });
});
