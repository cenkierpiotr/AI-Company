import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cosine, rrfMerge, searchInMemory, type ChunkDoc } from '../../src/kb/index.js';

interface Row { id: string; title: string; body: string; query: string; kind: string; expected: string }
const rows: Row[] = readFileSync(join(__dirname, '../../../../packages/testing/kb/pl-queries.jsonl'), 'utf8')
  .trim().split('\n').map((l) => JSON.parse(l) as Row);

// Deterministyczny embedding: hash tokenow (bez rozroznienia wariantow fleksyjnych po prefiksie 5 znakow).
const DIM = 256;
function embed(text: string): number[] {
  const v = new Array<number>(DIM).fill(0);
  for (const t of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 2)) {
    const s = t.slice(0, 5);
    let h = 0;
    for (const c of s) h = (h * 31 + c.charCodeAt(0)) % DIM;
    v[h] = (v[h] ?? 0) + 1;
  }
  return v;
}
const docs: ChunkDoc[] = rows.map((r) => ({
  chunkId: r.id, articleId: r.id, content: `${r.title}. ${r.body}`, embedding: embed(`${r.title}. ${r.body}`),
  state: 'published', trust: 'trusted',
}));

describe('wyszukiwanie hybrydowe KB (30 par PL)', () => {
  it('zbior ma 30 par', () => expect(rows.length).toBe(30));

  it('RRF scala obie listy: trafienie w obu wygrywa', () => {
    const m = rrfMerge([[{ chunkId: 'a', articleId: 'a' }, { chunkId: 'b', articleId: 'b' }], [{ chunkId: 'b', articleId: 'b' }]]);
    expect(m[0]?.chunkId).toBe('b');
    expect(m[0]?.score).toBeCloseTo(1 / 62 + 1 / 61, 10);
  });

  it('cosine jest 1 dla identycznych wektorow', () => expect(cosine([1, 2], [1, 2])).toBeCloseTo(1, 10));

  it('hybryda: recall@3 >= 0.9 na 30 zapytaniach', () => {
    let hit = 0;
    for (const r of rows) {
      const top = searchInMemory(docs, r.query, embed(r.query), { agentAutonomy: null, limit: 3 }).map((h) => h.articleId);
      if (top.includes(r.expected)) hit++;
    }
    expect(hit / rows.length).toBeGreaterThanOrEqual(0.9);
  });

  it('zapytania identyfikatorowe (FTS) trafiaja na pozycji 1', () => {
    for (const r of rows.filter((x) => x.kind === 'identifier')) {
      const top = searchInMemory(docs, r.query, embed(r.query), { agentAutonomy: null, limit: 1 });
      expect(top[0]?.articleId).toBe(r.expected);
    }
  });
});
