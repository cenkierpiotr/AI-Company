import { describe, expect, it } from 'vitest';
import { isQuietHours, runEmbedJob, chunkText } from '../../src/kb/index.js';

describe('guard ciszy nocnej embeddingow', () => {
  it('19:00-06:55 Warsaw to cisza (zima UTC+1 i lato UTC+2)', () => {
    expect(isQuietHours(new Date('2026-12-01T18:00:00Z'))).toBe(true); // 19:00 CET
    expect(isQuietHours(new Date('2026-12-01T17:59:00Z'))).toBe(false); // 18:59 CET
    expect(isQuietHours(new Date('2026-12-01T05:54:00Z'))).toBe(true); // 06:54 CET
    expect(isQuietHours(new Date('2026-12-01T05:55:00Z'))).toBe(false); // 06:55 CET
    expect(isQuietHours(new Date('2026-07-01T16:59:00Z'))).toBe(false); // 18:59 CEST
    expect(isQuietHours(new Date('2026-07-01T17:00:00Z'))).toBe(true); // 19:00 CEST
  });
  it('w nocy nie dotyka kolejki ani embeddera', async () => {
    let touched = false;
    const r = await runEmbedJob({
      now: () => new Date('2026-12-01T22:00:00Z'),
      store: { claim: async () => { touched = true; return []; }, saveChunks: async () => { touched = true; } },
      embedder: { embed: async () => { touched = true; return []; } },
    });
    expect(r.status).toBe('skipped_quiet');
    expect(touched).toBe(false);
  });
  it('w dzien przetwarza kolejke', async () => {
    const saved: number[] = [];
    const r = await runEmbedJob({
      now: () => new Date('2026-12-01T10:00:00Z'),
      store: { claim: async () => [{ articleId: 'a', body: 'x\n\ny' }], saveChunks: async (_a, c) => { saved.push(c.length); } },
      embedder: { embed: async (t) => t.map(() => [1]) },
    });
    expect(r).toEqual({ status: 'done', processed: 1 });
    expect(saved).toEqual([1]);
    expect(chunkText('a\n\nb', 1).length).toBe(2);
  });
});
