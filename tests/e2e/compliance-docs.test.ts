import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const docs = ['docs/compliance/intended-purpose.md', 'docs/compliance/ropa-draft.md'];
const EM_DASH = String.fromCharCode(0x2014);

describe('dokumenty zgodności M0', () => {
  it.each(docs)('%s istnieje i nie jest pusty', (p) => {
    expect(existsSync(resolve(root, p))).toBe(true);
    expect(readFileSync(resolve(root, p), 'utf8').length).toBeGreaterThan(1500);
  });

  it.each(docs)('%s: bez em-dash i bez sekretów', (p) => {
    const t = readFileSync(resolve(root, p), 'utf8');
    expect(t).not.toContain(EM_DASH);
    expect(t).not.toMatch(/(api[_-]?key|password|hasło|secret)\s*[:=]\s*\S{8,}/i);
    expect(t).not.toMatch(/\b\d{11}\b/);
  });

  it('cel zamierzony zawiera wykluczenie z zał. III pkt 4 i role dostawca/stosujący', () => {
    const t = readFileSync(resolve(root, docs[0]!), 'utf8');
    expect(t).toMatch(/załącznik\w* III/i);
    expect(t).toMatch(/pkt 4|punkt 4/i);
    expect(t).toMatch(/dostawc/i);
    expect(t).toMatch(/stosując/i);
  });

  it('szkic ROPA zawiera kategorie danych, odbiorców, retencję i środki bezpieczeństwa', () => {
    const t = readFileSync(resolve(root, docs[1]!), 'utf8');
    for (const k of [/kategori\w+ danych/i, /odbiorc/i, /retencj|okres przechowywania/i, /środk\w+ (techniczn|bezpiecze)/i, /art\. 30/i]) {
      expect(t).toMatch(k);
    }
  });
});
