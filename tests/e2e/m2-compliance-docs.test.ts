import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const docs = [
  'docs/compliance/rodo-m2.md',
  'docs/compliance/ai-act-art14-m2.md',
  'docs/compliance/m2-control-map.md',
  'docs/compliance/intended-purpose.md',
  'docs/compliance/ropa-draft.md',
];
const EM_DASH = String.fromCharCode(0x2014);

// M2-T14: dokumentacja zgodnosci warstwy organizacyjnej M2.
describe('dokumenty zgodnosci M2', () => {
  it.each(docs)('%s istnieje i nie jest pusty', (p) => {
    expect(existsSync(resolve(root, p))).toBe(true);
    expect(readFileSync(resolve(root, p), 'utf8').length).toBeGreaterThan(1000);
  });

  it.each(docs)('%s: bez em-dash i bez sekretow', (p) => {
    const t = readFileSync(resolve(root, p), 'utf8');
    expect(t).not.toContain(EM_DASH);
    expect(t).not.toMatch(/(api[_-]?key|password|hasło|secret)\s*[:=]\s*\S{8,}/i);
    expect(t).not.toMatch(/\b\d{11}\b/);
  });

  it('RODO M2: art. 33, 72 godziny, crypto-shredding, zastrzezenie', () => {
    const t = readFileSync(resolve(root, docs[0]!), 'utf8');
    expect(t).toMatch(/art\. 33/);
    expect(t).toMatch(/72 godzin/);
    expect(t).toMatch(/crypto-shredding/i);
    expect(t).toMatch(/nie stanowi porady prawnej/i);
  });

  it('AI Act art. 14: mapowanie lit. a-e', () => {
    const t = readFileSync(resolve(root, docs[1]!), 'utf8');
    for (const l of ['lit. a', 'lit. b', 'lit. c', 'lit. d', 'lit. e']) expect(t).toContain(l);
  });

  it('mapa kontroli: wszystkie 10 funkcji M2', () => {
    const t = readFileSync(resolve(root, docs[2]!), 'utf8');
    for (let i = 1; i <= 10; i++) expect(t).toMatch(new RegExp(`\\| ${i}\\. `));
  });
});
