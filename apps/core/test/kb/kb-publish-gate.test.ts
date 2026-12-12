import { describe, expect, it } from 'vitest';
import { publish, retire, submitForReview, type KbArticle, type KbPerson } from '../../src/kb/index.js';

const art = (o: Partial<KbArticle> = {}): KbArticle => ({
  id: 'a1', slug: 's', title: 't', body: 'b', state: 'in_review', trust: 'untrusted',
  authorPersonId: 'p-author', reviewedByPersonId: null, publishedAt: null, ...o,
});
const human: KbPerson = { id: 'p-rev', kind: 'human', isActive: true };
const now = new Date('2026-12-01T10:00:00Z');

describe('bramka publikacji KB', () => {
  it('agent nie publikuje', () => {
    const r = publish(art(), { id: 'ag', kind: 'agent', isActive: true }, now, 'c1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
  });
  it('autor nie recenzuje wlasnego artykulu', () => {
    const r = publish(art(), { ...human, id: 'p-author' }, now, 'c1');
    expect(r.ok).toBe(false);
  });
  it('nieaktywny czlowiek nie publikuje', () => {
    expect(publish(art(), { ...human, isActive: false }, now, 'c1').ok).toBe(false);
  });
  it('draft nie przechodzi od razu do published', () => {
    const r = publish(art({ state: 'draft' }), human, now, 'c1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('CONFLICT');
  });
  it('czlowiek po recenzji publikuje i artykul staje sie trusted', () => {
    const r = publish(art(), human, now, 'c1');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.article.state).toBe('published');
      expect(r.article.trust).toBe('trusted');
      expect(r.article.reviewedByPersonId).toBe('p-rev');
    }
  });
  it('pelny cykl draft -> in_review -> published -> retired', () => {
    const s = submitForReview(art({ state: 'draft' }), 'c');
    expect(s.ok && s.article.state).toBe('in_review');
    if (!s.ok) return;
    const p = publish(s.article, human, now, 'c');
    if (!p.ok) throw new Error('publish');
    const r = retire(p.article, 'c');
    expect(r.ok && r.article.state).toBe('retired');
  });
});
