import { createHash } from 'node:crypto';
import type { AuditEntry } from '@acos/contracts';
import { DocumentSigner, type BlobPort } from '../../src/documents/sign.js';
import { AGENT, CEO, OWNER, REVIEWER, STEPS, makeService } from './fixtures.js';

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

export class MemBlobs implements BlobPort {
  readonly map = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.map.set(key, bytes);
  }
}

export const PDF = new TextEncoder().encode('%PDF-1.4 tresc pisma testowego');

/** Dokument z wersja o skrocie PDF, przeprowadzony przez caly obieg do approved. */
export async function approvedDoc(approve = true) {
  const f = makeService();
  const r = await f.svc.create({
    actor: { personId: OWNER, role: 'owner' }, docType: 'LET', title: 'Pismo do kontrahenta', classification: 'internal',
    orgUnitId: null, retentionClass: 'ret-5y', file: { filePath: 'letters/x.pdf', checksumSha256: sha256(PDF) },
    steps: STEPS, correlationId: 'c0',
  });
  if (!r.ok) throw new Error('create failed');
  if (approve) {
    await f.svc.submit({ personId: OWNER, role: 'owner' }, r.document.id, 'c1');
    await f.svc.decide({ personId: REVIEWER, role: 'reviewer' }, r.document.id, 1, 'approve', null, 'c2');
    await f.svc.decide({ personId: CEO, role: 'ceo' }, r.document.id, 2, 'approve', null, 'c3');
  }
  const blobs = new MemBlobs();
  const auditOut: AuditEntry[] = [];
  const signer = new DocumentSigner({
    repo: f.repo, people: { get: async (id) => (id === AGENT ? { id, kind: 'agent', isActive: true } : { id, kind: 'human', isActive: true }) },
    audit: { append: async (e) => void auditOut.push(e) }, blobs, clock: { now: () => new Date('2026-12-01T12:00:00Z'), nowMs: () => 0 },
  });
  return { ...f, doc: r.document, blobs, signer, auditOut };
}

export { AGENT, CEO, OWNER, REVIEWER };
