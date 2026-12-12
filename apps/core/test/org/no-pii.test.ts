import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Test statyczny: moduł org i migracja 0021 nie mają pól z danymi osobowymi (tylko pii_ref/id).
const dir = join(import.meta.dirname, '../../src/org');
const FORBIDDEN = /\b(first_?name|last_?name|full_?name|email|pesel|phone|address|birth\w*)\b/i;

describe('brak PII w apps/core/src/org', () => {
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.ts'))) {
    it(`${f} nie zawiera pól danych osobowych`, () => {
      const src = readFileSync(join(dir, f), 'utf8');
      expect(src).not.toMatch(FORBIDDEN);
      expect(src).not.toContain('—');
    });
  }
});
