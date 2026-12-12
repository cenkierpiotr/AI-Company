import type { AuditPool } from '../audit/pool.js';
import type { AclSubject } from '../acl/filter.js';
import type { Embedder } from './embed-job.js';
import type { KbHitDto, KbSearchPort } from './routes.js';
import { buildSearchSql, rrfMerge, type RankedHit } from './search.js';

// W19: wyszukiwanie KB na Postgresie (RRF wektor + FTS). Bez embeddera tylko FTS (embeddingi licza sie poza cisza nocna).
const toHits = (r: { rows: unknown[] }): RankedHit[] =>
  r.rows.map((x) => {
    const o = x as Record<string, unknown>;
    return { chunkId: String(o['chunk_id']), articleId: String(o['article_id']) };
  });

export class PgKbSearch implements KbSearchPort {
  constructor(private readonly pool: AuditPool, private readonly embedder?: Embedder) {}

  async search(q: string, opts: { limit: number; subject: AclSubject }): Promise<KbHitDto[]> {
    const ctx = { agentAutonomy: null, limit: opts.limit, acl: opts.subject };
    let vec: number[] | undefined;
    if (this.embedder) {
      try {
        const v = (await this.embedder.embed([q]))[0];
        vec = v && v.length > 0 && v.every(Number.isFinite) ? v : undefined;
      } catch {
        vec = undefined; // embedder niedostepny: degradacja do samego FTS
      }
    }
    const sql = buildSearchSql(q, vec ?? [], ctx);
    const lists: RankedHit[][] = [];
    if (vec && vec.length > 0) {
      try {
        lists.push(toHits(await this.pool.query(sql.vector.text, sql.vector.values)));
      } catch {
        // brak pgvector / niezgodny wymiar: degradacja do samego FTS (ACL nadal w SQL)
      }
    }
    lists.push(toHits(await this.pool.query(sql.fts.text, sql.fts.values)));
    const merged = rrfMerge(lists).slice(0, opts.limit);
    if (merged.length === 0) return [];
    const meta = await this.pool.query(
      'SELECT c.id AS chunk_id, a.title, a.trust, c.content FROM kb_chunks c JOIN kb_articles a ON a.id = c.article_id WHERE c.id = ANY($1::uuid[])',
      [merged.map((m) => m.chunkId)],
    );
    const byId = new Map(meta.rows.map((r) => [String((r as Record<string, unknown>)['chunk_id']), r as Record<string, unknown>]));
    return merged.flatMap((m): KbHitDto[] => {
      const r = byId.get(m.chunkId);
      if (!r) return [];
      return [
        {
          chunk_id: m.chunkId,
          article_id: m.articleId,
          title: String(r['title']),
          snippet: String(r['content']).slice(0, 240),
          score: m.score,
          trust: r['trust'] === 'trusted' ? 'trusted' : 'untrusted',
        },
      ];
    });
  }
}
