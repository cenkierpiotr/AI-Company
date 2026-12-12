// M5-T04: wyszukiwanie hybrydowe (wektor cosine + FTS) scalone przez RRF (k=60), filtry w SQL.
import { aclPredicate, isAllowed, type AclEntry, type AclSubject } from '../acl/filter.js';
import type { Trust } from './lifecycle.js';

export const RRF_K = 60;

export interface RankedHit {
  chunkId: string;
  articleId: string;
}

export interface KbHit extends RankedHit {
  score: number;
}

export interface SearchContext {
  /** Autonomia agenta (0-5) lub null dla czlowieka. */
  agentAutonomy: number | null;
  limit?: number;
  /**
   * M5-T07: podmiot pytajacy. Gdy podany, filtr ACL dziala w SQL przed rankingiem (deny by default);
   * brak = kontekst systemowy (np. zadanie osadzania), bez filtra ACL.
   */
  acl?: AclSubject;
}

/** RRF: score = sum 1/(k + rank). Rangi liczone od 1. */
export function rrfMerge(lists: RankedHit[][], k = RRF_K): KbHit[] {
  const acc = new Map<string, KbHit>();
  for (const list of lists) {
    list.forEach((h, i) => {
      const prev = acc.get(h.chunkId);
      const add = 1 / (k + i + 1);
      acc.set(h.chunkId, prev ? { ...prev, score: prev.score + add } : { ...h, score: add });
    });
  }
  return [...acc.values()].sort((a, b) => b.score - a.score || a.chunkId.localeCompare(b.chunkId));
}

/** Agent L3+ widzi tylko tresc trusted (taint gating RAG). Czlowiek i agent L0-L2 widza opublikowane. */
export function allowedTrust(ctx: SearchContext): Trust[] {
  return ctx.agentAutonomy !== null && ctx.agentAutonomy >= 3 ? ['trusted'] : ['trusted', 'untrusted'];
}

export interface SearchSql {
  vector: { text: string; values: unknown[] };
  fts: { text: string; values: unknown[] };
}

/** Zapytania parametryzowane: filtry state/trust w SQL, nie po stronie aplikacji. */
export function buildSearchSql(queryText: string, queryEmbedding: number[], ctx: SearchContext): SearchSql {
  const limit = ctx.limit ?? 20;
  const trust = allowedTrust(ctx);
  // Filtr ACL w WHERE (parametry $4..$8), wiec LIMIT i ranking dzialaja juz na widocznych wierszach.
  const acl = ctx.acl ? aclPredicate('kb', ctx.acl, 'read', 4) : null;
  const filter = `a.state = 'published' AND a.trust = ANY($3::text[])${acl ? ` AND ${acl.text}` : ''}`;
  const extra = acl ? acl.values : [];
  return {
    vector: {
      text: `SELECT c.id AS chunk_id, c.article_id FROM kb_chunks c JOIN kb_articles a ON a.id = c.article_id WHERE ${filter} AND c.embedding IS NOT NULL ORDER BY c.embedding <=> $1::vector LIMIT $2`,
      values: [`[${queryEmbedding.join(',')}]`, limit, trust, ...extra],
    },
    fts: {
      text: `SELECT c.id AS chunk_id, c.article_id FROM kb_chunks c JOIN kb_articles a ON a.id = c.article_id WHERE ${filter} AND c.tsv @@ plainto_tsquery('simple', $1) ORDER BY ts_rank(c.tsv, plainto_tsquery('simple', $1)) DESC LIMIT $2`,
      values: [queryText, limit, trust, ...extra],
    },
  };
}

export interface ChunkDoc {
  chunkId: string;
  articleId: string;
  content: string;
  embedding: number[];
  state: string;
  trust: Trust;
  /** Wpisy ACL artykulu (M5-T07); brak lub pusta lista = nikt poza kontekstem systemowym. */
  acl?: AclEntry[];
}

export function cosine(a: number[], b: number[]): number {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += (a[i] ?? 0) * (b[i] ?? 0);
    na += (a[i] ?? 0) ** 2;
    nb += (b[i] ?? 0) ** 2;
  }
  return na && nb ? d / Math.sqrt(na * nb) : 0;
}

const tok = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);

/** Referencyjna implementacja w pamieci (testy bez Postgresa), ta sama semantyka co SQL. */
export function searchInMemory(docs: ChunkDoc[], queryText: string, queryEmbedding: number[], ctx: SearchContext): KbHit[] {
  return rankPool(docs, queryText, queryEmbedding, ctx).hits;
}

/** Strona wynikow: `total` to liczba widocznych trafien przed obcieciem do limitu (bez niedostepnych). */
export function searchPageInMemory(
  docs: ChunkDoc[], queryText: string, queryEmbedding: number[], ctx: SearchContext,
): { hits: KbHit[]; total: number } {
  return rankPool(docs, queryText, queryEmbedding, ctx);
}

function rankPool(docs: ChunkDoc[], queryText: string, queryEmbedding: number[], ctx: SearchContext): { hits: KbHit[]; total: number } {
  const trust = allowedTrust(ctx);
  const acl = ctx.acl;
  // ACL przed rankingiem: niedostepne fragmenty nie wchodza do puli, wiec nie wplywaja na rangi ani total.
  const pool = docs.filter(
    (d) => d.state === 'published' && trust.includes(d.trust) && (!acl || isAllowed(d.acl ?? [], acl, 'read')),
  );
  const q = new Set(tok(queryText));
  const vec = [...pool].sort((a, b) => cosine(b.embedding, queryEmbedding) - cosine(a.embedding, queryEmbedding));
  const fts = pool
    .map((d) => ({ d, n: tok(d.content).filter((t) => q.has(t)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.d);
  const lim = ctx.limit ?? 20;
  const merged = rrfMerge([vec, fts]);
  return { hits: merged.slice(0, lim), total: merged.length };
}
