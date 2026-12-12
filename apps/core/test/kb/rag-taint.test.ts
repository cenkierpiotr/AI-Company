import { describe, expect, it } from 'vitest';
import { allowedTrust, buildSearchSql, searchInMemory, type ChunkDoc } from '../../src/kb/index.js';

const mk = (id: string, trust: 'trusted' | 'untrusted', state = 'published'): ChunkDoc => ({
  chunkId: id, articleId: id, content: 'procedura reset hasla', embedding: [1, 0], state, trust,
});
const docs = [mk('t', 'trusted'), mk('u', 'untrusted'), mk('d', 'trusted', 'draft')];

describe('taint gating RAG', () => {
  it('agent L3+ widzi tylko trusted', () => {
    for (const lvl of [3, 4, 5]) expect(allowedTrust({ agentAutonomy: lvl })).toEqual(['trusted']);
    const ids = searchInMemory(docs, 'reset hasla', [1, 0], { agentAutonomy: 3 }).map((h) => h.chunkId);
    expect(ids).toEqual(['t']);
  });
  it('czlowiek i agent L2 widza trusted i untrusted, nigdy draftu', () => {
    for (const ctx of [{ agentAutonomy: null }, { agentAutonomy: 2 }]) {
      const ids = searchInMemory(docs, 'reset hasla', [1, 0], ctx).map((h) => h.chunkId).sort();
      expect(ids).toEqual(['t', 'u']);
    }
  });
  it('filtr taint i stanu jest w SQL', () => {
    const q = buildSearchSql('x', [1, 0], { agentAutonomy: 4 });
    for (const part of [q.vector, q.fts]) {
      expect(part.text).toContain("a.state = 'published'");
      expect(part.text).toContain('a.trust = ANY($3::text[])');
      expect(part.values[2]).toEqual(['trusted']);
    }
  });
});
