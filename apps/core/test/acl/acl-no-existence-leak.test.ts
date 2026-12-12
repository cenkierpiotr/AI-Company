import type { AuditSink } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAccess, InMemoryAclStore, type AclSubject } from '../../src/acl/index.js';
import { searchInMemory, searchPageInMemory, type ChunkDoc } from '../../src/kb/index.js';
import { OWNER, REVIEWER, createDraft, makeService } from '../documents/fixtures.js';

const stranger: AclSubject = { kind: 'human', personId: REVIEWER, teamIds: [], orgUnitIds: [] };
const sink: AuditSink = { append: async () => undefined };

describe('brak wycieku istnienia dokumentow', () => {
  it('niedostepny i nieistniejacy dokument daja ten sam blad', async () => {
    const { svc, repo } = makeService();
    const doc = await createDraft(svc);
    const access = new DocumentAccess({ repo, acl: new InMemoryAclStore(), audit: sink });
    const denied = await access.read(stranger, doc.id, 'c');
    const missing = await access.read(stranger, '99999999-0000-4000-8000-000000000000', 'c');
    expect(denied.ok).toBe(false);
    expect(missing.ok).toBe(false);
    if (!denied.ok && !missing.ok) {
      expect(denied.error.code).toBe('NOT_FOUND');
      expect(denied.error.message).toBe(missing.error.message);
      expect(denied.error.code).toBe(missing.error.code);
    }
  });

  it('proba nadania dostepu do niedostepnego dokumentu wyglada jak brak dokumentu', async () => {
    const { svc, repo } = makeService();
    const doc = await createDraft(svc);
    const access = new DocumentAccess({ repo, acl: new InMemoryAclStore(), audit: sink });
    const a = await access.grant(stranger, doc.id, 'person', REVIEWER, 'read', 'c');
    const b = await access.grant(stranger, '99999999-0000-4000-8000-000000000000', 'person', REVIEWER, 'read', 'c');
    expect(!a.ok && a.error.code).toBe('NOT_FOUND');
    expect(!b.ok && b.error.code).toBe('NOT_FOUND');
  });

  it('lista i total nie roznia sie od stanu bez niedostepnych dokumentow', async () => {
    const { svc, repo } = makeService();
    await createDraft(svc);
    await createDraft(svc);
    const access = new DocumentAccess({ repo, acl: new InMemoryAclStore(), audit: sink });
    const asStranger = await access.list(stranger);
    expect(asStranger).toEqual({ documents: [], total: 0 });
    const asOwner = await access.list({ kind: 'human', personId: OWNER, teamIds: [], orgUnitIds: [] });
    expect(asOwner.total).toBe(2);
  });

  it('KB: total i liczba trafien liczy tylko widoczne fragmenty', () => {
    const mk = (id: string, allowed: boolean): ChunkDoc => ({
      chunkId: id, articleId: id, content: 'tajna procedura zwolnien', embedding: [1, 0], state: 'published', trust: 'trusted',
      acl: allowed ? [{ subjectType: 'person', subjectId: REVIEWER, permission: 'read' }] : [],
    });
    const docs = [mk('a', true), mk('b', false), mk('c', false)];
    const page = searchPageInMemory(docs, 'tajna procedura zwolnien', [1, 0], { agentAutonomy: null, acl: stranger });
    expect(page.total).toBe(1);
    expect(page.hits.map((h) => h.chunkId)).toEqual(['a']);
    const none = searchPageInMemory([mk('b', false)], 'tajna procedura zwolnien', [1, 0], { agentAutonomy: null, acl: stranger });
    expect(none).toEqual({ hits: [], total: 0 });
    // brak acl w kontekscie systemowym nie zmienia dotychczasowego zachowania
    expect(searchInMemory(docs, 'tajna procedura zwolnien', [1, 0], { agentAutonomy: null })).toHaveLength(3);
  });
});
