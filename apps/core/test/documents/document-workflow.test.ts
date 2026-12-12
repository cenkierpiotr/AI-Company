import { describe, expect, it } from 'vitest';
import { diffVersions } from '../../src/documents/service.js';
import { validateWorkflowSpec } from '../../src/documents/workflow.js';
import { CEO, OWNER, REVIEWER, SHA_B, STEPS, createDraft, makeService } from './fixtures.js';

describe('walidacja obiegu RACI', () => {
  it('wymaga dokladnie jednego Accountable na ostatnim kroku', () => {
    expect(validateWorkflowSpec(STEPS).ok).toBe(true);
    expect(validateWorkflowSpec([]).ok).toBe(false);
    expect(validateWorkflowSpec([{ stepNo: 1, requiredRole: 'a', isAccountable: false }]).ok).toBe(false);
    expect(validateWorkflowSpec([{ stepNo: 1, requiredRole: 'a', isAccountable: true }, { stepNo: 2, requiredRole: 'b', isAccountable: false }]).ok).toBe(false);
    const two = validateWorkflowSpec([{ stepNo: 1, requiredRole: 'a', isAccountable: true }, { stepNo: 2, requiredRole: 'b', isAccountable: true }]);
    expect(two.ok).toBe(false);
    expect(two.error?.code).toBe('RACI_INVALID');
  });
});

describe('obieg dokumentu', () => {
  it('pelna sciezka draft -> in_review -> approved -> archived z audytem i zdarzeniami', async () => {
    const { svc, audit, events } = makeService();
    const doc = await createDraft(svc);
    expect(doc.number).toBe('POL/2026/1');
    expect((await svc.submit({ personId: OWNER, role: 'owner' }, doc.id, 'c2')).ok).toBe(true);
    const s1 = await svc.decide({ personId: REVIEWER, role: 'reviewer' }, doc.id, 1, 'approve', null, 'c3');
    expect(s1.ok && s1.document.status).toBe('in_review');
    const s2 = await svc.decide({ personId: CEO, role: 'ceo' }, doc.id, 2, 'approve', 'ok', 'c4');
    expect(s2.ok && s2.document.status).toBe('approved');
    expect((await svc.archive({ personId: OWNER, role: 'owner' }, doc.id, 'c5')).ok).toBe(true);
    const actions = audit.map((a) => a.action);
    expect(actions).toEqual(['document.created', 'document.submitted', 'document.step_approved', 'document.approved', 'document.archived']);
    expect(events.map((e) => e.subject)).toContain('evt.document.approved');
    // Brak tytulu (potencjalne PII) w zdarzeniach i audycie.
    expect(JSON.stringify([events, audit])).not.toContain('Polityka');
  });

  it('osoba z inna rola dostaje Actionable Error i dokument zostaje w in_review', async () => {
    const { svc } = makeService();
    const doc = await createDraft(svc);
    await svc.submit({ personId: OWNER, role: 'owner' }, doc.id, 'c2');
    const r = await svc.decide({ personId: CEO, role: 'ceo' }, doc.id, 1, 'approve', null, 'c3');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    const wrongOrder = await svc.decide({ personId: CEO, role: 'ceo' }, doc.id, 2, 'approve', null, 'c3');
    expect(!wrongOrder.ok && wrongOrder.error.code).toBe('CONFLICT');
  });

  it('odrzucenie wraca do draft i zeruje obieg; nowa wersja tylko w draft', async () => {
    const { svc, repo } = makeService();
    const doc = await createDraft(svc);
    await svc.submit({ personId: OWNER, role: 'owner' }, doc.id, 'c2');
    expect((await svc.addVersion({ personId: OWNER, role: 'owner' }, doc.id, { filePath: 'x', checksumSha256: SHA_B }, 'c')).ok).toBe(false);
    const rej = await svc.decide({ personId: REVIEWER, role: 'reviewer' }, doc.id, 1, 'reject', 'popraw', 'c3');
    expect(rej.ok && rej.document.status).toBe('draft');
    expect((await repo.listSteps(doc.id)).every((s) => s.status === 'pending')).toBe(true);
    const v2 = await svc.addVersion({ personId: OWNER, role: 'owner' }, doc.id, { filePath: 'docs/pol-2.pdf', checksumSha256: SHA_B }, 'c4');
    expect(v2.ok && v2.version.versionNum).toBe(2);
  });

  it('historia wersji zawiera liste roznic metadanych', async () => {
    const { svc } = makeService();
    const doc = await createDraft(svc);
    await svc.addVersion({ personId: OWNER, role: 'owner' }, doc.id, { filePath: 'docs/pol-2.pdf', checksumSha256: SHA_B }, 'c');
    const h = await svc.history(doc.id);
    expect(h?.versions).toHaveLength(2);
    expect(h?.diffs).toEqual([{ from: 1, to: 2, changed: ['file_path', 'checksum_sha256'] }]);
    expect(diffVersions([])).toEqual([]);
  });

  it('rejestr korespondencji nadaje unikalne numery PIS', async () => {
    const { svc } = makeService();
    const doc = await createDraft(svc);
    const a = await svc.registerCorrespondence({ personId: OWNER, role: 'owner' }, doc.id, 'in', 'cp-1', new Date('2026-12-01T09:00:00Z'), 'c');
    const b = await svc.registerCorrespondence({ personId: OWNER, role: 'owner' }, doc.id, 'in', 'cp-2', new Date('2026-12-01T09:00:00Z'), 'c');
    expect(a.ok && b.ok && a.entry.number).toBe('PIS-IN/2026/1');
    expect(a.ok && b.ok && b.entry.number).toBe('PIS-IN/2026/2');
    const bad = await svc.registerCorrespondence({ personId: OWNER, role: 'owner' }, doc.id, 'out', 'jan kowalski@x.pl', new Date(), 'c');
    expect(bad.ok).toBe(false);
  });
});
