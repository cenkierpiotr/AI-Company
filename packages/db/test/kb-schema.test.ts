import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR } from '@acos/db';

const sql = readFileSync(join(DEFAULT_DIR, '0132_kb.sql'), 'utf8');

describe('0132_kb.sql', () => {
  it('tabele i indeksy hybrydowe', () => {
    for (const t of ['kb_articles', 'kb_article_versions', 'kb_chunks', 'kb_embed_queue']) {
      expect(sql).toMatch(new RegExp(`CREATE TABLE ${t} `));
    }
    expect(sql).toMatch(/vector\(1024\)/);
    expect(sql).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
    expect(sql).toMatch(/USING gin \(tsv\)/);
  });
  it('publikacja wymaga recenzenta i trusted na poziomie CHECK', () => {
    expect(sql).toMatch(/kb_published_needs_review/);
    expect(sql).toMatch(/reviewed_by_person_id IS NOT NULL AND published_at IS NOT NULL AND trust = 'trusted'/);
  });
  it('wersje sa niemutowalne dla app_rw', () => {
    expect(sql).toMatch(/REVOKE DELETE ON kb_article_versions FROM app_rw/);
    expect(sql).toMatch(/REVOKE UPDATE ON kb_article_versions FROM app_rw/);
  });
});
