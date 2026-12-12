import { describe, expect, it } from 'vitest';
import { CEO, PDF, approvedDoc, sha256 } from './sign-fixtures.js';

const container = (hash: string): Uint8Array =>
  new TextEncoder().encode(`<ds:Signature><ds:DigestValue>${Buffer.from(hash, 'hex').toString('base64')}</ds:DigestValue><!--${hash}--></ds:Signature>`);

describe('podpis kwalifikowany doczepiany (XAdES/PAdES)', () => {
  it('kontener zwiazany ze skrotem wersji zostaje zapisany w blobie i na wersji', async () => {
    const { signer, doc, repo, blobs, auditOut } = await approvedDoc();
    const v = (await repo.listVersions(doc.id))[0]!;
    const r = await signer.attachExternalSignature({ personId: CEO, role: 'ceo' }, doc.id, v.id, container(sha256(PDF)), 'xades', 'c');
    expect(r.ok).toBe(true);
    const key = `signatures/${doc.id}/${v.id}.xades`;
    expect(blobs.map.has(key)).toBe(true);
    expect((await repo.getVersion(v.id))?.signatureBlobKey).toBe(key);
    expect(auditOut.find((a) => a.action === 'document.signed')?.meta).toMatchObject({ kind: 'qualified', format: 'xades', sha256: sha256(PDF) });
  });

  it('odrzuca kontener o innym skrocie i nic nie zapisuje', async () => {
    const { signer, doc, repo, blobs } = await approvedDoc();
    const v = (await repo.listVersions(doc.id))[0]!;
    const r = await signer.attachExternalSignature({ personId: CEO, role: 'ceo' }, doc.id, v.id, container('c'.repeat(64)), 'pades', 'c');
    expect(!r.ok && r.error.code).toBe('VALIDATION_FAILED');
    expect(blobs.map.size).toBe(0);
    expect((await repo.getVersion(v.id))?.signatureBlobKey).toBeNull();
  });

  it('odrzuca wersje z innego dokumentu i nieznana wersje', async () => {
    const { signer, doc } = await approvedDoc();
    const r = await signer.attachExternalSignature({ personId: CEO, role: 'ceo' }, doc.id, '99999999-0000-4000-8000-000000000000', container(sha256(PDF)), 'xades', 'c');
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
  });
});
