import type { AuditEntry, AuditSink } from '@acos/contracts';
import { describe, expect, it } from 'vitest';
import { DocumentAccess, InMemoryAclStore, aclPredicate, isAllowed, type AclSubject } from '../../src/acl/index.js';
import { AGENT, CEO, OWNER, REVIEWER, createDraft, makeService } from '../documents/fixtures.js';

const TEAM = '20000000-0000-4000-8000-000000000001';
const UNIT = '30000000-0000-4000-8000-000000000001';

const human = (personId: string, teamIds: string[] = [], orgUnitIds: string[] = []): AclSubject => ({ kind: 'human', personId, teamIds, orgUnitIds });
const agent = (personId: string): AclSubject => ({ kind: 'agent', personId, teamIds: [], orgUnitIds: [] });

async function setup() {
  const { svc, repo } = makeService();
  const doc = await createDraft(svc);
  const audit: AuditEntry[] = [];
  const sink: AuditSink = { append: async (e) => void audit.push(e) };
  const acl = new InMemoryAclStore();
  return { doc, repo, acl, audit, access: new DocumentAccess({ repo, acl, audit: sink }) };
}

describe('ACL dokumentow: deny by default', () => {
  it('pusta lista ACL nie daje nikomu dostepu poza wlascicielem', () => {
    expect(isAllowed([], human(REVIEWER), 'read')).toBe(false);
    expect(isAllowed([], agent(AGENT), 'read')).toBe(false);
  });

  it('write implikuje read, read nie implikuje write', () => {
    const e = [{ subjectType: 'person' as const, subjectId: REVIEWER, permission: 'read' as const }];
    expect(isAllowed(e, human(REVIEWER), 'read')).toBe(true);
    expect(isAllowed(e, human(REVIEWER), 'write')).toBe(false);
    const w = [{ subjectType: 'person' as const, subjectId: REVIEWER, permission: 'write' as const }];
    expect(isAllowed(w, human(REVIEWER), 'read')).toBe(true);
  });

  it('podmiot typu person nie pasuje do agenta o tym samym id i odwrotnie', () => {
    const p = [{ subjectType: 'person' as const, subjectId: AGENT, permission: 'read' as const }];
    expect(isAllowed(p, agent(AGENT), 'read')).toBe(false);
    const a = [{ subjectType: 'agent' as const, subjectId: AGENT, permission: 'read' as const }];
    expect(isAllowed(a, agent(AGENT), 'read')).toBe(true);
    expect(isAllowed(a, human(AGENT), 'read')).toBe(false);
  });

  it('zespol i jednostka organizacyjna daja dostep przez czlonkostwo', () => {
    const t = [{ subjectType: 'team' as const, subjectId: TEAM, permission: 'read' as const }];
    expect(isAllowed(t, human(CEO, [TEAM]), 'read')).toBe(true);
    expect(isAllowed(t, human(CEO), 'read')).toBe(false);
    const u = [{ subjectType: 'org_unit' as const, subjectId: UNIT, permission: 'read' as const }];
    expect(isAllowed(u, human(CEO, [], [UNIT]), 'read')).toBe(true);
  });
});

describe('DocumentAccess', () => {
  it('wlasciciel czyta zawsze, obcy dopiero po nadaniu dostepu', async () => {
    const { access, doc } = await setup();
    expect((await access.read(human(OWNER), doc.id, 'c')).ok).toBe(true);
    expect((await access.read(human(REVIEWER), doc.id, 'c')).ok).toBe(false);
    const g = await access.grant(human(OWNER), doc.id, 'person', REVIEWER, 'read', 'c');
    expect(g.ok).toBe(true);
    expect((await access.read(human(REVIEWER), doc.id, 'c')).ok).toBe(true);
  });

  it('agent bez wpisu nie czyta, a agent nie moze nadawac dostepu nawet z write', async () => {
    const { access, doc, acl } = await setup();
    expect((await access.read(agent(AGENT), doc.id, 'c')).ok).toBe(false);
    await acl.grant(doc.id, { subjectType: 'agent', subjectId: AGENT, permission: 'write' });
    expect((await access.read(agent(AGENT), doc.id, 'c')).ok).toBe(true);
    const g = await access.grant(agent(AGENT), doc.id, 'person', REVIEWER, 'read', 'c');
    expect(g.ok).toBe(false);
    expect(!g.ok && g.error.code).toBe('FORBIDDEN');
  });

  it('nadanie dostepu trafia do audytu bez tresci dokumentu', async () => {
    const { access, doc, audit } = await setup();
    await access.grant(human(OWNER), doc.id, 'team', TEAM, 'read', 'cid-1');
    const e = audit.find((a) => a.action === 'document.acl_granted');
    expect(e?.meta).toMatchObject({ target_id: doc.id, subject_type: 'team', permission: 'read', correlation_id: 'cid-1' });
  });

  it('odczyt dokumentu wrazliwego jest w audycie, zwyklego nie', async () => {
    const { svc, repo } = makeService();
    const r = await svc.create({
      actor: { personId: OWNER, role: 'owner' }, docType: 'POL', title: 'Umowa poufna', classification: 'confidential',
      orgUnitId: null, retentionClass: 'ret-5y', file: { filePath: 'docs/x.pdf', checksumSha256: 'a'.repeat(64) },
      steps: [{ stepNo: 1, requiredRole: 'ceo', isAccountable: true }], correlationId: 'c',
    });
    if (!r.ok) throw new Error('create failed');
    const plain = await createDraft(svc);
    const audit: AuditEntry[] = [];
    const access = new DocumentAccess({ repo, acl: new InMemoryAclStore(), audit: { append: async (e) => void audit.push(e) } });
    await access.read(human(OWNER), plain.id, 'c1');
    expect(audit).toHaveLength(0);
    await access.read(human(OWNER), r.document.id, 'c2');
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'document.read_sensitive', actor: { kind: 'human', id: OWNER } });
    expect(JSON.stringify(audit[0])).not.toContain('Umowa poufna');
  });
});

describe('aclPredicate (SQL)', () => {
  it('buduje parametryzowany predykat z numeracja od base, bez wartosci w tekscie', () => {
    const p = aclPredicate('kb', human(REVIEWER, [TEAM], [UNIT]), 'read', 4);
    expect(p.text).toContain('FROM kb_acl x');
    expect(p.text).toContain('x.article_id = a.id');
    expect(p.text).toContain('$4::text');
    expect(p.text).toContain('$8::text[]');
    expect(p.text).not.toContain(REVIEWER);
    expect(p.values).toEqual(['person', REVIEWER, [TEAM], [UNIT], ['read', 'write']]);
  });

  it('dla dokumentow wlasciciel jest uwzgledniony, agent dostaje typ agent', () => {
    const p = aclPredicate('document', agent(AGENT), 'write', 1);
    expect(p.text).toContain('d.owner_person_id = $2::uuid');
    expect(p.text).toContain('FROM document_acl x');
    expect(p.values[0]).toBe('agent');
    expect(p.values[4]).toEqual(['write']);
  });
});
