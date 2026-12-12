import type { AuditEntry, AuditSink } from '@acos/contracts';
import { InMemoryNumberAllocator } from '../../src/documents/numbering.js';
import { InMemoryDocumentRepo } from '../../src/documents/repo.js';
import { DocumentService, type EventPublisher, type PersonRow } from '../../src/documents/service.js';

export const OWNER = '00000000-0000-4000-8000-000000000001';
export const REVIEWER = '00000000-0000-4000-8000-000000000002';
export const CEO = '00000000-0000-4000-8000-000000000003';
export const AGENT = '00000000-0000-4000-8000-0000000000a1';
export const SHA_A = 'a'.repeat(64);
export const SHA_B = 'b'.repeat(64);

export const STEPS = [
  { stepNo: 1, requiredRole: 'reviewer', isAccountable: false },
  { stepNo: 2, requiredRole: 'ceo', isAccountable: true },
];

export function makeService() {
  const audit: AuditEntry[] = [];
  const events: Array<{ subject: string; payload: Record<string, unknown> }> = [];
  const sink: AuditSink = { append: async (e) => void audit.push(e) };
  const bus: EventPublisher = { publish: async (subject, payload) => void events.push({ subject, payload }) };
  const people = new Map<string, PersonRow>([
    [OWNER, { id: OWNER, kind: 'human', isActive: true }],
    [REVIEWER, { id: REVIEWER, kind: 'human', isActive: true }],
    [CEO, { id: CEO, kind: 'human', isActive: true }],
    [AGENT, { id: AGENT, kind: 'agent', isActive: true }],
  ]);
  let n = 0;
  const repo = new InMemoryDocumentRepo();
  const svc = new DocumentService({
    repo, numbers: new InMemoryNumberAllocator(), people: { get: async (id) => people.get(id) ?? null },
    audit: sink, events: bus, clock: { now: () => new Date('2026-12-01T10:00:00Z'), nowMs: () => Date.parse('2026-12-01T10:00:00Z') },
    newId: () => `10000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  return { svc, repo, audit, events };
}

export async function createDraft(svc: DocumentService) {
  const r = await svc.create({
    actor: { personId: OWNER, role: 'owner' }, docType: 'POL', title: 'Polityka bezpieczenstwa', classification: 'internal',
    orgUnitId: null, retentionClass: 'ret-5y', file: { filePath: 'docs/pol-1.pdf', checksumSha256: SHA_A },
    steps: STEPS, correlationId: 'c1',
  });
  if (!r.ok) throw new Error('create failed');
  return r.document;
}
