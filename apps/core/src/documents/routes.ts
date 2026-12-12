import { createError } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendError, sendValidation } from '../http/reply.js';
import type { AdminIdentity } from '../safety/routes.js';
import type { DocStatus, DocumentRecord, DocumentRepo, DocumentVersion } from './repo.js';
import type { WorkflowStep } from './workflow.js';
import type { DocumentSigner } from './sign.js';
import type { LetterGenerator } from '../letters/generator.js';

// W19: odczyt rejestru dokumentow dla UI. Ksztalt odpowiedzi = apps/web/src/documents/model.ts
// (DocumentListed, DocumentVersionView, WorkflowStepView). Odczyt: admin, approver, compliance.

export interface DocumentRouteDeps {
  repo: Pick<DocumentRepo, 'listDocuments' | 'getDocument' | 'listVersions' | 'listSteps'>;
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
  /** Trasy zapisu (podpis, pisma). Bez tego pola rejestrowane sa tylko trasy odczytu. */
  write?: DocumentWriteDeps;
}

export interface DocumentWriteDeps {
  signer: Pick<DocumentSigner, 'sign' | 'attachExternalSignature'>;
  letters: Pick<LetterGenerator, 'generate'>;
  /** Odczyt bloba (np. PDF wersji) z weryfikacja skrotu. */
  blobs: { get(key: string, expectedSha256?: string): Promise<Uint8Array> };
  /** Tozsamosc CZLOWIEKA: `id` to personId (nie accountId). */
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

/** Limit PDF w body: 10 MiB binarnie (base64 ok. 14 mln znakow); bodyLimit trasy z zapasem na koperte JSON. */
export const MAX_SIGN_BASE64_CHARS = 14_000_000;
const SIGN_BODY_LIMIT = 15 * 1024 * 1024;
const SignBody = z.object({ pdf_base64: z.string().min(1).max(MAX_SIGN_BASE64_CHARS, 'PDF przekracza limit 10 MiB.').optional() }).strict();
const ExternalBody = z
  .object({
    version_id: z.string().uuid(),
    format: z.enum(['xades', 'pades']),
    container_base64: z.string().min(1).max(MAX_SIGN_BASE64_CHARS, 'Kontener przekracza limit 10 MiB.'),
  })
  .strict();
const LetterBody = z
  .object({
    template: z.string().min(1).max(50_000),
    vars: z.record(z.string(), z.string()).default({}),
    title: z.string().min(1).max(300),
    doc_type: z.string().min(1).max(8),
    org_unit_id: z.string().uuid().nullable().default(null),
    retention_class: z.string().min(1).max(64),
    steps: z
      .array(z.object({ step_no: z.number().int().positive(), required_role: z.string().min(1), is_accountable: z.boolean() }).strict())
      .min(1)
      .max(20),
  })
  .strict();

const ListQuery = z.object({ status: z.enum(['draft', 'in_review', 'approved', 'archived']).optional() }).strict();
const IdParams = z.object({ id: z.string().uuid() });

export function documentView(d: DocumentRecord) {
  return {
    id: d.id,
    number: d.number,
    doc_type: d.docType,
    title: d.title,
    classification: d.classification,
    status: d.status,
    retention_class: d.retentionClass,
    created_at: d.createdAt.toISOString(),
  };
}

export function versionView(v: DocumentVersion) {
  return {
    id: v.id,
    version_num: v.versionNum,
    checksum_sha256: v.checksumSha256,
    signed_by_person_id: v.signedByPersonId,
    created_by_actor: v.createdByActor,
    created_at: v.createdAt.toISOString(),
    meta: { file_path: v.filePath },
  };
}

export function stepView(s: WorkflowStep) {
  return { step_no: s.stepNo, required_role: s.requiredRole, status: s.status, decided_by_person_id: s.decidedByPersonId };
}

export async function guardRead(
  req: FastifyRequest,
  reply: FastifyReply,
  authenticate: DocumentRouteDeps['authenticate'],
  what: string,
): Promise<AdminIdentity | undefined> {
  const cid = randomUUID();
  const who = await authenticate(req);
  if (!who) {
    sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    return undefined;
  }
  if (who.role !== 'admin' && who.role !== 'approver' && who.role !== 'compliance') {
    sendError(reply, createError({ code: 'FORBIDDEN', message: `Brak dostepu do: ${what}.`, correlation_id: cid }));
    return undefined;
  }
  return who;
}

export function registerDocumentRoutes(app: FastifyInstance, deps: DocumentRouteDeps): void {
  app.get('/api/v1/documents', async (req, reply) => {
    if (!(await guardRead(req, reply, deps.authenticate, 'rejestru dokumentow'))) return reply;
    const q = ListQuery.safeParse(req.query);
    if (!q.success) return sendValidation(reply, randomUUID(), 'Niepoprawne zapytanie o dokumenty.', q.error.issues);
    const docs = await deps.repo.listDocuments(q.data.status as DocStatus | undefined);
    docs.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.number.localeCompare(b.number));
    return reply.code(200).send({ documents: docs.map(documentView) });
  });

  app.get('/api/v1/documents/:id', async (req, reply) => {
    if (!(await guardRead(req, reply, deps.authenticate, 'dokumentu'))) return reply;
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, randomUUID(), 'Niepoprawny identyfikator dokumentu.', p.error.issues);
    const doc = await deps.repo.getDocument(p.data.id);
    if (!doc) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiego dokumentu.', correlation_id: randomUUID() }));
    const [versions, steps] = await Promise.all([deps.repo.listVersions(doc.id), deps.repo.listSteps(doc.id)]);
    return reply.code(200).send({
      ...documentView(doc),
      versions: versions.map(versionView),
      steps: [...steps].sort((a, b) => a.stepNo - b.stepNo).map(stepView),
    });
  });

  if (deps.write) registerWriteRoutes(app, deps.write, deps.repo);
}

/** Zapis: tylko czlowiek z rola approver/admin (agent nigdy nie podpisuje, ADR-0014). */
async function guardWrite(
  req: FastifyRequest,
  reply: FastifyReply,
  authenticate: DocumentWriteDeps['authenticate'],
  what: string,
): Promise<AdminIdentity | undefined> {
  const cid = randomUUID();
  const who = await authenticate(req);
  if (!who) {
    sendError(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    return undefined;
  }
  if (who.role !== 'admin' && who.role !== 'approver') {
    sendError(reply, createError({ code: 'FORBIDDEN', message: `Tylko approver lub admin moze: ${what}.`, correlation_id: cid }));
    return undefined;
  }
  return who;
}

const decodeB64 = (s: string): Uint8Array | null => (/^[A-Za-z0-9+/]+={0,2}$/.test(s) && s.length % 4 === 0 ? Buffer.from(s, 'base64') : null);

function registerWriteRoutes(app: FastifyInstance, w: DocumentWriteDeps, repo: DocumentRouteDeps['repo']): void {
  app.post('/api/v1/documents/:id/sign', { bodyLimit: SIGN_BODY_LIMIT }, async (req, reply) => {
    const who = await guardWrite(req, reply, w.authenticate, 'podpisywac dokumenty');
    if (!who) return reply;
    const cid = randomUUID();
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator dokumentu.', p.error.issues);
    const b = SignBody.safeParse(req.body ?? {});
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawne dane podpisu.', b.error.issues);
    let pdf: Uint8Array;
    if (b.data.pdf_base64 !== undefined) {
      const dec = decodeB64(b.data.pdf_base64);
      if (!dec) return sendValidation(reply, cid, 'Niepoprawne dane podpisu.', [{ path: ['pdf_base64'], message: 'Oczekiwano base64.' }]);
      pdf = dec;
    } else {
      // Domyslnie PDF to blob aktualnej wersji (skrot weryfikuje adapter).
      const doc = await repo.getDocument(p.data.id);
      if (!doc) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie ma takiego dokumentu.', correlation_id: cid }));
      const version = (await repo.listVersions(doc.id)).find((v) => v.id === doc.currentVersionId);
      if (!version) return sendError(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono wersji dokumentu.', correlation_id: cid }));
      try {
        pdf = await w.blobs.get(version.filePath, version.checksumSha256);
      } catch {
        return sendError(reply, createError({ code: 'CONFLICT', message: 'Nie mozna odczytac PDF wersji z magazynu (brak lub niezgodny skrot).', correlation_id: cid }));
      }
    }
    const r = await w.signer.sign({ personId: who.id, role: who.role }, p.data.id, pdf, cid);
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(200).send({ version: versionView(r.version), sha256: r.sha256 });
  });

  app.post('/api/v1/documents/:id/external-signature', { bodyLimit: SIGN_BODY_LIMIT }, async (req, reply) => {
    const who = await guardWrite(req, reply, w.authenticate, 'doczepiac podpis kwalifikowany');
    if (!who) return reply;
    const cid = randomUUID();
    const p = IdParams.safeParse(req.params);
    if (!p.success) return sendValidation(reply, cid, 'Niepoprawny identyfikator dokumentu.', p.error.issues);
    const b = ExternalBody.safeParse(req.body);
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawne dane podpisu zewnetrznego.', b.error.issues);
    const container = decodeB64(b.data.container_base64);
    if (!container) return sendValidation(reply, cid, 'Niepoprawne dane podpisu zewnetrznego.', [{ path: ['container_base64'], message: 'Oczekiwano base64.' }]);
    const r = await w.signer.attachExternalSignature({ personId: who.id, role: who.role }, p.data.id, b.data.version_id, container, b.data.format, cid);
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(200).send({ version: versionView(r.version), blob_key: r.blobKey });
  });

  app.post('/api/v1/letters', async (req, reply) => {
    const who = await guardWrite(req, reply, w.authenticate, 'generowac pisma');
    if (!who) return reply;
    const cid = randomUUID();
    const b = LetterBody.safeParse(req.body);
    if (!b.success) return sendValidation(reply, cid, 'Niepoprawne dane pisma.', b.error.issues);
    const r = await w.letters.generate({
      actor: { personId: who.id, role: who.role },
      template: b.data.template, vars: b.data.vars, title: b.data.title, docType: b.data.doc_type,
      orgUnitId: b.data.org_unit_id, retentionClass: b.data.retention_class,
      steps: b.data.steps.map((s) => ({ stepNo: s.step_no, requiredRole: s.required_role, isAccountable: s.is_accountable })),
      author: { kind: 'human', id: who.id }, correlationId: cid,
    });
    if (!r.ok) return sendError(reply, r.error);
    return reply.code(201).send({ document: documentView(r.document), sha256: r.sha256, blob_key: r.blobKey });
  });
}
