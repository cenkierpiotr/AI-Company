import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const docs = ['docs/compliance/whistleblowing.md', 'docs/compliance/ai-literacy-program.md'];
const EM_DASH = String.fromCharCode(0x2014);

// M1-T15: dokumenty procedury whistleblowingu i programu AI literacy (art. 4 AI Act).
describe('dokumenty zgodności M1-T15', () => {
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

  it('procedura whistleblowingu: kanał anonimowy, 7 dni na potwierdzenie, dostęp tylko compliance', () => {
    const t = readFileSync(resolve(root, docs[0]!), 'utf8');
    expect(t).toMatch(/anonimow/i);
    expect(t).toMatch(/7 dni|siedmiu dni/i);
    expect(t).toMatch(/compliance/i);
    expect(t).toMatch(/IP|adres IP/i);
    expect(t).toMatch(/dyrektyw[ąa] (o ochronie )?osób zgłaszających|2025\/2670/i);
  });

  it('procedura wskazuje, że szkic wymaga zatwierdzenia człowieka', () => {
    const t = readFileSync(resolve(root, docs[0]!), 'utf8');
    expect(t).toMatch(/zatwierdza|zatwierdzenia/i);
  });

  it('program AI literacy: art. 4 AI Act, poziomy zgodności z wiedzą, role i moduły', () => {
    const t = readFileSync(resolve(root, docs[1]!), 'utf8');
    expect(t).toMatch(/art\. 4 AI Act|art\. 4 rozporządzenia o AI/i);
    expect(t).toMatch(/AI literacy|kompetencji AI/i);
    expect(t).toMatch(/moduł|modułów/i);
    expect(t).toMatch(/załogant|pracownik/i);
    expect(t).toMatch(/zatwierdza|zatwierdzenia/i);
  });
});
