// Wymaga Postgresa z pgvector (ACOS_TEST_DATABASE_URL, kontener postgres-test): uruchamiac na serwerze testowym, nie lokalnie bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmbedder } from '../../src/kb/embedder.js';
import { PgKbSearch } from '../../src/kb/pg-search.js';
import type { AuditPool } from '../../src/audit/pool.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let author: string;
let reviewer: string;
let stranger: string;
const emb = new FakeEmbedder();
const subj = (id: string) => ({ kind: 'human' as const, personId: id, teamIds: [], orgUnitIds: [] });

beforeAll(async () => {
  db = await createTestDb('w20-kb-hybrid', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const person = async (): Promise<string> => (await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`)).rows[0].id as string;
  author = await person();
  reviewer = await person();
  stranger = await person();
  const [v] = await emb.embed(['zwrot towaru']);
  const a = await pool.query(
    `INSERT INTO kb_articles (slug, title, body, state, trust, author_person_id, reviewed_by_person_id, published_at)
     VALUES ('prywatny', 'prywatny', 'zwrot towaru', 'published', 'trusted', $1, $2, now()) RETURNING id`,
    [author, reviewer],
  );
  await pool.query(`INSERT INTO kb_chunks (article_id, chunk_idx, content, embedding) VALUES ($1, 0, 'zwrot towaru', $2::vector)`, [
    a.rows[0].id,
    `[${(v ?? []).join(',')}]`,
  ]);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgKbSearch hybrydowo na pgvector', () => {
  it('ACL prefilter: obcy (brak wpisu ACL) nie widzi artykulu przez wektor ani FTS', async () => {
    const s = new PgKbSearch(pool as unknown as AuditPool, emb);
    expect(await s.search('zwrot towaru', { limit: 5, subject: subj(stranger) })).toEqual([]);
  });
  it('embedder rzucajacy blad: FTS nadal dziala (bez wyjatku)', async () => {
    const s = new PgKbSearch(pool as unknown as AuditPool, { embed: async (): Promise<number[][]> => { throw new Error('down'); } });
    await expect(s.search('zwrot', { limit: 5, subject: subj(stranger) })).resolves.toEqual([]);
  });
});
