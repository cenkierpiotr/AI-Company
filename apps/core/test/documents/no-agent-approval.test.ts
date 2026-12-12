import { describe, expect, it } from 'vitest';
import { AGENT, OWNER, createDraft, makeService } from './fixtures.js';

describe('agent nie zatwierdza dokumentow', () => {
  it('agent dostaje FORBIDDEN w kazdym kroku, dokument pozostaje w in_review, proba trafia do audytu', async () => {
    const ctx = makeService();
    const { svc, audit } = ctx;
    const doc = await createDraft(svc);
    await svc.submit({ personId: OWNER, role: 'owner' }, doc.id, 'c2');
    for (const stepNo of [1, 2]) {
      const r = await svc.decide({ personId: AGENT, role: stepNo === 1 ? 'reviewer' : 'ceo' }, doc.id, stepNo, 'approve', null, 'cx');
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    }
    const { repo } = ctx;
    expect((await repo.getDocument(doc.id))?.status).toBe('in_review');
    const denied = audit.filter((a) => a.action === 'document.decision_denied');
    expect(denied).toHaveLength(2);
    expect(denied[0]?.actor.kind).toBe('agent');
  });

  it('agent nie moze zlozyc, zarchiwizowac ani zostac wlascicielem', async () => {
    const { svc } = makeService();
    const created = await svc.create({
      actor: { personId: AGENT, role: 'owner' }, docType: 'POL', title: 't', classification: 'internal', orgUnitId: null,
      retentionClass: 'r', file: { filePath: 'f', checksumSha256: 'a'.repeat(64) },
      steps: [{ stepNo: 1, requiredRole: 'ceo', isAccountable: true }], correlationId: 'c',
    });
    expect(created.ok).toBe(false);
    const doc = await createDraft(svc);
    expect((await svc.submit({ personId: AGENT, role: 'owner' }, doc.id, 'c')).ok).toBe(false);
    expect((await svc.archive({ personId: AGENT, role: 'owner' }, doc.id, 'c')).ok).toBe(false);
  });
});
