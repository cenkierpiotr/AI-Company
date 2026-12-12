import { describe, expect, it } from 'vitest';
import { AGENT, PDF, approvedDoc, sha256 } from './sign-fixtures.js';

describe('agent nigdy nie podpisuje', () => {
  it('sign: agent dostaje FORBIDDEN, wersja zostaje niepodpisana, audyt odnotowuje odmowe', async () => {
    const { signer, doc, repo, auditOut } = await approvedDoc();
    const r = await signer.sign({ personId: AGENT, role: 'ceo' }, doc.id, PDF, 'c');
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    expect((await repo.listVersions(doc.id))[0]!.signedByPersonId).toBeNull();
    expect(auditOut.find((a) => a.action === 'document.sign_denied')?.meta).toMatchObject({ reason_code: 'FORBIDDEN', result: 'denied' });
    expect(auditOut.some((a) => a.action === 'document.signed')).toBe(false);
  });

  it('attachExternalSignature: agent rowniez odrzucony', async () => {
    const { signer, doc, repo, blobs } = await approvedDoc();
    const v = (await repo.listVersions(doc.id))[0]!;
    const c = new TextEncoder().encode(sha256(PDF));
    const r = await signer.attachExternalSignature({ personId: AGENT, role: 'ceo' }, doc.id, v.id, c, 'xades', 'c');
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    expect(blobs.map.size).toBe(0);
  });
});
