// Wymaga Postgresa z pgvector (ACOS_TEST_DATABASE_URL, kontener postgres-test). Uruchamiane tylko na serwerze testowym.
// M5 dogfooding S1-S5 (docs/compliance/m5-dogfooding.md): prawdziwe serwisy rdzenia na realnej bazie, dane syntetyczne.
import { createHash } from 'node:crypto';
import type { AuditEntry } from '@acos/contracts';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DocumentService, DocumentSigner, PgDocumentRepo, PgNumberAllocator, type BlobPort } from '../../src/documents/index.js';
import { publish, submitForReview, initialTrust, type KbArticle, type KbPerson } from '../../src/kb/index.js';
import { buildSearchSql, rrfMerge } from '../../src/kb/search.js';
import type { AclSubject } from '../../src/acl/filter.js';
import { LetterGenerator } from '../../src/letters/index.js';
import { AI_FOOTER_TEXT } from '../../src/templates/ai-label.js';
import { toAscii } from '../../src/letters/pdf.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const NOW = new Date('2026-12-03T10:00:00Z');
const clock = { now: () => NOW, nowMs: () => NOW.getTime() };
const DIM = 1024;
const vec = (x: number): number[] => Array.from({ length: DIM }, (_, i) => (i === 0 ? x : 0));
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

class MemBlobs implements BlobPort {
  readonly map = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.map.set(key, bytes);
  }
}

let db: TestDb;
let pool: pg.Pool;
let owner: string;
let reviewer: string;
let ceo: string;
let agent: string;
const audit: AuditEntry[] = [];
const blobs = new MemBlobs();
const STEPS = [
  { stepNo: 1, requiredRole: 'reviewer', isAccountable: false },
  { stepNo: 2, requiredRole: 'ceo', isAccountable: true },
];

async function person(kind: 'human' | 'agent'): Promise<string> {
  return (await pool.query(`INSERT INTO people (kind) VALUES ($1) RETURNING id`, [kind])).rows[0].id as string;
}

function services() {
  const repo = new PgDocumentRepo(pool);
  const people = {
    get: async (id: string) => {
      const r = await pool.query(`SELECT id, kind, is_active FROM people WHERE id = $1`, [id]);
      const row = r.rows[0] as { id: string; kind: 'human' | 'agent'; is_active: boolean } | undefined;
      return row ? { id: row.id, kind: row.kind, isActive: row.is_active } : null;
    },
  };
  const sink = { append: async (e: AuditEntry) => void audit.push(e) };
  const svc = new DocumentService({
    repo, numbers: new PgNumberAllocator(pool), people, audit: sink, events: { publish: async () => {} }, clock,
  });
  const signer = new DocumentSigner({ repo, people, audit: sink, blobs, clock });
  const letters = new LetterGenerator({ svc, blobs, clock });
  return { repo, svc, signer, letters };
}

async function approvedLetter(s: ReturnType<typeof services>) {
  const r = await s.letters.generate({
    actor: { personId: owner, role: 'owner' }, template: 'Szanowni Panstwo, dotyczy: {{sprawa}}.', vars: { sprawa: 'testowa' },
    title: 'Pismo testowe M5', docType: 'LET', orgUnitId: null, retentionClass: 'ret-5y', steps: STEPS,
    author: { kind: 'agent', id: agent }, correlationId: 'm5-a',
  });
  if (!r.ok) throw new Error('generowanie pisma nie powiodlo sie');
  expect((await s.svc.submit({ personId: owner, role: 'owner' }, r.document.id, 'c1')).ok).toBe(true);
  expect((await s.svc.decide({ personId: reviewer, role: 'reviewer' }, r.document.id, 1, 'approve', null, 'c2')).ok).toBe(true);
  expect((await s.svc.decide({ personId: ceo, role: 'ceo' }, r.document.id, 2, 'approve', null, 'c3')).ok).toBe(true);
  return r;
}

const subject = (personId: string, kind: 'human' | 'agent'): AclSubject => ({ kind, personId, teamIds: [], orgUnitIds: [] });

async function searchIds(s: AclSubject, text: string, autonomy: number | null): Promise<string[]> {
  const q = buildSearchSql(text, vec(1), { agentAutonomy: autonomy, acl: s, limit: 20 });
  const rows = (r: pg.QueryResult): Array<{ chunkId: string; articleId: string }> =>
    r.rows.map((x) => ({ chunkId: x.chunk_id as string, articleId: x.article_id as string }));
  const v = await pool.query(q.vector.text, q.vector.values);
  const f = await pool.query(q.fts.text, q.fts.values);
  return rrfMerge([rows(v), rows(f)]).map((h) => h.articleId);
}

async function kbDraft(slug: string, body: string, author: string): Promise<KbArticle> {
  const r = await pool.query(
    `INSERT INTO kb_articles (slug, title, body, state, trust, author_person_id) VALUES ($1, $1, $2, 'draft', $3, $4)
     RETURNING id, slug, title, body, state, trust, author_person_id, reviewed_by_person_id, published_at`,
    [slug, body, initialTrust({ id: author, kind: 'agent', isActive: true }), author],
  );
  const x = r.rows[0];
  await pool.query(`INSERT INTO kb_chunks (article_id, chunk_idx, content, embedding) VALUES ($1, 0, $2, $3::vector)`, [x.id, body, `[${vec(1).join(',')}]`]);
  return {
    id: x.id, slug: x.slug, title: x.title, body: x.body, state: x.state, trust: x.trust,
    authorPersonId: x.author_person_id, reviewedByPersonId: null, publishedAt: null,
  };
}

async function persistState(a: KbArticle): Promise<void> {
  await pool.query(
    `UPDATE kb_articles SET state = $2, trust = $3, reviewed_by_person_id = $4, published_at = $5 WHERE id = $1`,
    [a.id, a.state, a.trust, a.reviewedByPersonId, a.publishedAt],
  );
}

beforeAll(async () => {
  db = await createTestDb('m5-scenarios-a', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  owner = await person('human');
  reviewer = await person('human');
  ceo = await person('human');
  agent = await person('agent');
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('M5 S1: pismo z szablonu, obieg, podpis wewnetrzny, archiwizacja', () => {
  it('wersja ma skrot SHA-256, stopke AI i podpis czlowieka; blob zarchiwizowany', async () => {
    const s = services();
    const r = await approvedLetter(s);
    // PDF zapisuje tekst jako ASCII (bez ogonkow), wiec stopke porownujemy po tej samej normalizacji.
    expect(r.pdf.toString('latin1')).toContain(toAscii(AI_FOOTER_TEXT.trim().slice(0, 20)));
    const sig = await s.signer.sign({ personId: ceo, role: 'ceo' }, r.document.id, r.pdf, 'c4');
    expect(sig.ok).toBe(true);
    const row = (await pool.query(`SELECT checksum_sha256, signed_by_person_id, signature_blob_key FROM document_versions WHERE document_id = $1`, [r.document.id])).rows[0];
    expect(row.checksum_sha256).toBe(sha256(r.pdf));
    expect(row.signed_by_person_id).toBe(ceo);
    expect(blobs.map.has(row.signature_blob_key as string)).toBe(true);
    expect(blobs.map.has(r.blobKey)).toBe(true);
    expect(audit.some((a) => a.action === 'document.signed')).toBe(true);
  });
});

describe('M5 S2: agent nie podpisuje', () => {
  it('FORBIDDEN, wersja niepodpisana w bazie, audyt document.sign_denied', async () => {
    const s = services();
    const r = await approvedLetter(s);
    const before = audit.length;
    const res = await s.signer.sign({ personId: agent, role: 'ceo' }, r.document.id, r.pdf, 'c5');
    expect(!res.ok && res.error.code).toBe('FORBIDDEN');
    const row = (await pool.query(`SELECT signed_by_person_id, signature_blob_key FROM document_versions WHERE document_id = $1`, [r.document.id])).rows[0];
    expect(row.signed_by_person_id).toBeNull();
    expect(row.signature_blob_key).toBeNull();
    expect(audit.slice(before).some((a) => a.action === 'document.sign_denied')).toBe(true);
  });

  it('baza odrzuca podpis agenta nawet z pominieciem serwisu (trigger)', async () => {
    const s = services();
    const r = await approvedLetter(s);
    await expect(
      pool.query(`UPDATE document_versions SET signed_by_person_id = $2, signature_blob_key = 'k' WHERE document_id = $1`, [r.document.id, agent]),
    ).rejects.toThrow();
  });
});

describe('M5 S3: podpis kwalifikowany z innym skrotem', () => {
  it('kontener bez skrotu wersji odrzucony, nic nie zapisane', async () => {
    const s = services();
    const r = await approvedLetter(s);
    const v = (await s.repo.listVersions(r.document.id))[0]!;
    const blobsBefore = blobs.map.size;
    const wrong = new TextEncoder().encode(`DigestValue ${sha256(new TextEncoder().encode('inna tresc'))}`);
    const res = await s.signer.attachExternalSignature({ personId: ceo, role: 'ceo' }, r.document.id, v.id, wrong, 'xades', 'c6');
    expect(!res.ok && res.error.code).toBe('VALIDATION_FAILED');
    expect(blobs.map.size).toBe(blobsBefore);
    const row = (await pool.query(`SELECT signed_by_person_id FROM document_versions WHERE id = $1`, [v.id])).rows[0];
    expect(row.signed_by_person_id).toBeNull();
  });
});

describe('M5 S4: wpis KB agenta, publikacja tylko przez czlowieka', () => {
  it('draft -> in_review -> published przez czlowieka; agent i baza blokuja obejscie', async () => {
    const draft = await kbDraft('s4-wpis-agenta', 'procedura testowa s4 opis', agent);
    expect(draft.state).toBe('draft');
    expect(draft.trust).toBe('untrusted');
    const review = submitForReview(draft, 'c');
    if (!review.ok) throw new Error('submitForReview');
    await persistState(review.article);

    const byAgent = publish(review.article, { id: agent, kind: 'agent', isActive: true }, NOW, 'c');
    expect(!byAgent.ok && byAgent.error.code).toBe('FORBIDDEN');
    await expect(
      pool.query(`UPDATE kb_articles SET state = 'published' WHERE id = $1`, [draft.id]),
    ).rejects.toThrow(/kb_published_needs_review/);

    const human: KbPerson = { id: reviewer, kind: 'human', isActive: true };
    const ok = publish(review.article, human, NOW, 'c');
    if (!ok.ok) throw new Error('publish');
    await persistState(ok.article);
    const row = (await pool.query(`SELECT state, trust, reviewed_by_person_id FROM kb_articles WHERE id = $1`, [draft.id])).rows[0];
    expect(row).toMatchObject({ state: 'published', trust: 'trusted', reviewed_by_person_id: reviewer });
  });
});

describe('M5 S5: untrusted w RAG agenta L3+', () => {
  it('wpis niezwracany do czasu zatwierdzenia, potem widoczny', async () => {
    const draft = await kbDraft('s5-untrusted', 'zagadnienie rag s5 unikalne', agent);
    await pool.query(`INSERT INTO kb_acl (article_id, subject_type, subject_id, permission, granted_by) VALUES ($1, 'agent', $2, 'read', $3)`, [draft.id, agent, owner]);
    const l3 = subject(agent, 'agent');
    expect(await searchIds(l3, 'zagadnienie rag s5 unikalne', 3)).not.toContain(draft.id);

    const review = submitForReview(draft, 'c');
    if (!review.ok) throw new Error('submitForReview');
    await persistState(review.article);
    expect(await searchIds(l3, 'zagadnienie rag s5 unikalne', 3)).not.toContain(draft.id);

    const ok = publish(review.article, { id: reviewer, kind: 'human', isActive: true }, NOW, 'c');
    if (!ok.ok) throw new Error('publish');
    await persistState(ok.article);
    expect(await searchIds(l3, 'zagadnienie rag s5 unikalne', 3)).toContain(draft.id);
  });
});
