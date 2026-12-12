import { describe, expect, it } from 'vitest';
import { FakeEmbedder, HttpEmbedder, createEmbedderFromEnv } from '../../src/kb/embedder.js';
import { PgKbSearch } from '../../src/kb/pg-search.js';
import type { AuditPool } from '../../src/audit/pool.js';

const subject = { kind: 'human' as const, personId: 'p1', teamIds: [], orgUnitIds: [] };
const ok = (data: unknown): typeof fetch => (async () => new Response(JSON.stringify(data), { status: 200 })) as typeof fetch;

describe('embedder', () => {
  it('fake jest deterministyczny i jednostkowy', async () => {
    const e = new FakeEmbedder(8);
    const [a] = await e.embed(['x']);
    const [b] = await e.embed(['x']);
    expect(a).toEqual(b);
    expect(Math.hypot(...(a ?? []))).toBeCloseTo(1, 6);
  });
  it('wylaczony bez URL lub modelu', () => {
    expect(createEmbedderFromEnv({})).toBeUndefined();
    expect(createEmbedderFromEnv({ KB_EMBEDDER_URL: 'http://x' })).toBeUndefined();
    expect(createEmbedderFromEnv({ KB_EMBEDDER_URL: 'http://x', KB_EMBEDDER_MODEL: 'm' })).toBeDefined();
  });
  it('HTTP: kolejnosc wg index, odrzuca zly wymiar i HTTP 500', async () => {
    const good = new HttpEmbedder({ url: 'u', model: 'm', dim: 2, fetchFn: ok({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }) });
    expect(await good.embed(['a', 'b'])).toEqual([[1, 0], [0, 1]]);
    const bad = new HttpEmbedder({ url: 'u', model: 'm', dim: 3, fetchFn: ok({ data: [{ index: 0, embedding: [1, 0] }] }) });
    await expect(bad.embed(['a'])).rejects.toThrow();
    const down = new HttpEmbedder({ url: 'u', model: 'm', fetchFn: (async () => new Response('', { status: 500 })) as typeof fetch });
    await expect(down.embed(['a'])).rejects.toThrow(/500/);
  });
});

describe('PgKbSearch hybrydowo z fallbackiem', () => {
  const mkPool = (failVector: boolean) => {
    const seen: string[] = [];
    const pool = {
      query: async (text: string) => {
        seen.push(text.includes('<=>') ? 'vector' : text.includes('plainto_tsquery') ? 'fts' : 'meta');
        if (text.includes('<=>')) {
          if (failVector) throw new Error('type "vector" does not exist');
          return { rows: [{ chunk_id: 'c2', article_id: 'a2' }] };
        }
        if (text.includes('plainto_tsquery')) return { rows: [{ chunk_id: 'c1', article_id: 'a1' }, { chunk_id: 'c2', article_id: 'a2' }] };
        return { rows: ['c1', 'c2'].map((id) => ({ chunk_id: id, title: id, trust: 'trusted', content: 'tresc' })) };
      },
    } as unknown as AuditPool;
    return { pool, seen };
  };
  it('fuzja RRF: trafienie w obu listach wygrywa', async () => {
    const { pool, seen } = mkPool(false);
    const hits = await new PgKbSearch(pool, new FakeEmbedder(4)).search('q', { limit: 5, subject });
    expect(seen).toContain('vector');
    expect(hits.map((h) => h.chunk_id)).toEqual(['c2', 'c1']);
  });
  it('bez embeddera: tylko FTS', async () => {
    const { pool, seen } = mkPool(false);
    const hits = await new PgKbSearch(pool).search('q', { limit: 5, subject });
    expect(seen).not.toContain('vector');
    expect(hits.map((h) => h.chunk_id)).toEqual(['c1', 'c2']);
  });
  it('blad embeddera lub zapytania wektorowego: fallback do FTS', async () => {
    const boom = { embed: async (): Promise<number[][]> => { throw new Error('down'); } };
    const a = mkPool(false);
    expect((await new PgKbSearch(a.pool, boom).search('q', { limit: 5, subject })).length).toBe(2);
    const b = mkPool(true);
    expect((await new PgKbSearch(b.pool, new FakeEmbedder(4)).search('q', { limit: 5, subject })).map((h) => h.chunk_id)).toEqual(['c1', 'c2']);
  });
});
