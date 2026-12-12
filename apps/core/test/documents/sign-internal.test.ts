import { describe, expect, it } from 'vitest';
import { CEO, OWNER, PDF, approvedDoc, sha256 } from './sign-fixtures.js';

describe('podpis wewnetrzny (ADR-0014)', () => {
  it('zatwierdzajacy czlowiek podpisuje: skrot w audycie, rekord w blobie, wersja podpisana', async () => {
    const { signer, doc, repo, auditOut, blobs } = await approvedDoc();
    const r = await signer.sign({ personId: CEO, role: 'ceo' }, doc.id, PDF, 'cid-1');
    expect(r.ok).toBe(true);
    const v = (await repo.listVersions(doc.id))[0]!;
    expect(v.signedByPersonId).toBe(CEO);
    expect(v.signatureBlobKey).toBe(`signatures/${doc.id}/${v.id}.internal.json`);
    const rec = JSON.parse(new TextDecoder().decode(blobs.map.get(v.signatureBlobKey!)));
    expect(rec).toMatchObject({ algorithm: 'sha256', sha256: sha256(PDF), signed_by: CEO });
    const e = auditOut.find((a) => a.action === 'document.signed');
    expect(e?.meta).toMatchObject({ target_id: doc.id, sha256: sha256(PDF), kind: 'internal', correlation_id: 'cid-1' });
  });

  it('odmawia gdy dokument nie jest zatwierdzony', async () => {
    const { signer, doc } = await approvedDoc(false);
    const r = await signer.sign({ personId: CEO, role: 'ceo' }, doc.id, PDF, 'c');
    expect(!r.ok && r.error.code).toBe('CONFLICT');
  });

  it('odmawia osobie, ktora nie zatwierdzila kroku Accountable', async () => {
    const { signer, doc } = await approvedDoc();
    const r = await signer.sign({ personId: OWNER, role: 'owner' }, doc.id, PDF, 'c');
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
  });

  it('odmawia gdy skrot PDF nie zgadza sie z wersja', async () => {
    const { signer, doc } = await approvedDoc();
    const r = await signer.sign({ personId: CEO, role: 'ceo' }, doc.id, new TextEncoder().encode('inna tresc'), 'c');
    expect(!r.ok && r.error.code).toBe('CONFLICT');
  });

  it('podpisanej wersji nie da sie podpisac ponownie (niezmiennosc)', async () => {
    const { signer, doc, repo } = await approvedDoc();
    await signer.sign({ personId: CEO, role: 'ceo' }, doc.id, PDF, 'c');
    const again = await signer.sign({ personId: CEO, role: 'ceo' }, doc.id, PDF, 'c');
    expect(!again.ok && again.error.code).toBe('CONFLICT');
    const v = (await repo.listVersions(doc.id))[0]!;
    expect(await repo.signVersion(v.id, OWNER, 'x')).toBe(false);
  });
});
