import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { guardInput } from '../src/input.js';
import { maskPii } from '../src/pii.js';
import { validateLlmOutput } from '../src/output.js';

describe('review 2026-11-30: guardrails', () => {
  it('G1: limit rozmiaru obowiązuje także po normalizacji NFKC (ekspansja)', () => {
    const r = guardInput('ﷺ'.repeat(300), { source: 'email:a@b.pl', correlation_id: 'c', maxBytes: 1000 });
    expect(r.ok).toBe(false);
  });

  it('G2: pole "constructor"/"toString" spoza schematu jest wykrywane', () => {
    const s = z.object({ a: z.number() });
    for (const k of ['constructor', 'toString', 'hasOwnProperty']) {
      const r = validateLlmOutput(s, `{"a":1,"${k}":2}`, { correlation_id: 'c' });
      expect(r.ok, k).toBe(false);
    }
  });

  it('G3: maskPii nie ujawnia tekstu przy nakładających się trafieniach', () => {
    const text = 'xx 123456789 yy';
    const out = maskPii(text, [
      { kind: 'pesel', start: 3, end: 12 },
      { kind: 'phone', start: 5, end: 9 },
    ]);
    expect(out).not.toMatch(/\d/);
  });
});
