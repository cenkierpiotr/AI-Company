// Wymaga Postgresa z pgvector (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rrfMerge, buildSearchSql } from '../../src/kb/search.js';
import type { AclSubject } from '../../src/acl/filter.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let author: string;
let reviewer: string;
let allowedPerson: string;
let stranger: string;
let agentId: string;
const ARTICLES: Record<string, string> = {};
const DIM = 1024;
const vec = (x: number): number[] => Array.from({ length: DIM }, (_, i) => (i === 0 ? x : 0));

const subject = (personId: string, kind: 'human' | 'agent' = 'human'): AclSubject => ({ kind, personId, teamIds: [], orgUnitIds: [] });

async function run(s: AclSubject, text: string, embedding: number[], limit = 20): Promise<string[]> {
  const q = buildSearchSql(text, embedding, { agentAutonomy: s.kind === 'agent' ? 1 : null, acl: s, limit });
  const v = await pool.query(q.vector.text, q.vector.values);
  const f = await pool.query(q.fts.text, q.fts.values);
  const rows = (r: pg.QueryResult): Array<{ chunkId: string; articleId: string }> =>
    r.rows.map((x) => ({ chunkId: x.chunk_id as string, articleId: x.article_id as string }));
  return rrfMerge([rows(v), rows(f)]).map((h) => h.articleId);
}

async function article(slug: string, content: string, e: number): Promise<string> {
  const a = await pool.query(
    `INSERT INTO kb_articles (slug, title, body, state, trust, author_person_id, reviewed_by_person_id, published_at)
     VALUES ($1, $1, $2, 'published', 'trusted', $3, $4, now()) RETURNING id`,
    [slug, content, author, reviewer],
  );
  const id = a.rows[0].id as string;
  await pool.query(`INSERT INTO kb_chunks (article_id, chunk_idx, content, embedding) VALUES ($1, 0, $2, $3::vector)`, [id, content, `[${vec(e).join(',')}]`]);
  ARTICLES[slug] = id;
  return id;
}

beforeAll(async () => {
  db = await createTestDb('m5-t07-rag-acl', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const person = async (kind: 'human' | 'agent'): Promise<string> =>
    (await pool.query(`INSERT INTO people (kind) VALUES ($1) RETURNING id`, [kind])).rows[0].id as string;
  author = await person('human');
  reviewer = await person('human');
  allowedPerson = await person('human');
  stranger = await person('human');
  agentId = await person('agent');
  const open = await article('procedura-otwarta', 'procedura reset hasla dla wszystkich', 1);
  const secret = await article('procedura-tajna', 'procedura zwolnien grupowych tajna', 1);
  await pool.query(`INSERT INTO kb_acl (article_id, subject_type, subject_id, permission, granted_by) VALUES ($1, 'person', $2, 'read', $3)`, [open, allowedPerson, author]);
  await pool.query(`INSERT INTO kb_acl (article_id, subject_type, subject_id, permission, granted_by) VALUES ($1, 'person', $2, 'read', $3)`, [open, stranger, author]);
  await pool.query(`INSERT INTO kb_acl (article_id, subject_type, subject_id, permission, granted_by) VALUES ($1, 'person', $2, 'read', $3)`, [secret, allowedPerson, author]);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('RAG: filtr ACL przed rankingiem (Postgres)', () => {
  it('uprawniony widzi oba artykuly, obcy tylko otwarty', async () => {
    const all = await run(subject(allowedPerson), 'procedura', vec(1));
    expect(new Set(all)).toEqual(new Set([ARTICLES['procedura-otwarta'], ARTICLES['procedura-tajna']]));
    const few = await run(subject(stranger), 'procedura', vec(1));
    expect(few).toEqual([ARTICLES['procedura-otwarta']]);
  });

  it('zapytanie dokladnie o tresc niedostepnego dokumentu nic nie zwraca', async () => {
    expect(await run(subject(stranger), 'procedura zwolnien grupowych tajna', vec(1))).not.toContain(ARTICLES['procedura-tajna']);
  });

  it('agent bez wpisu ACL nie dostaje fragmentow, nawet gdy nie ma innych trafien', async () => {
    expect(await run(subject(agentId, 'agent'), 'procedura zwolnien grupowych tajna', vec(1))).toEqual([]);
  });

  it('filtr dziala przed LIMIT: limit 1 zwraca widoczny artykul, nie pusty wynik po obcieciu', async () => {
    const hits = await run(subject(stranger), 'procedura zwolnien grupowych tajna', vec(1), 1);
    expect(hits).toEqual([ARTICLES['procedura-otwarta']]);
  });
});
