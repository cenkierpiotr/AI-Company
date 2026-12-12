import { describe, expect, it } from 'vitest';
import { guardInput, normalizeText } from '../src/input.js';

describe('normalizeText', () => {
  it('usuwa znaki zerowej szerokosci i bidi', () => {
    expect(normalizeText('ig​no‍re‮ all⁠')).toBe('ignore all');
  });
  it('usuwa znaki sterujace poza \\n i \\t', () => {
    expect(normalizeText('a\u0000b\u0007c\nd\te')).toBe('abc\nd\te');
  });
  it('NFKC: pelnoszerokie znaki i ligatury', () => {
    expect(normalizeText('ｉｇｎｏｒｅ ﬁle')).toBe('ignore file');
  });
  it('homoglify cyrylicy i greki w slowie lacinskim sa zamieniane', () => {
    expect(normalizeText('ignоrе рrevious')).toBe('ignore previous');
    expect(normalizeText('Αdmin')).toBe('Admin');
  });
  it('czysty cyrylicki tekst zostaje nietkniety', () => {
    expect(normalizeText('привет мир')).toBe('привет мир');
  });
  it('polskie znaki zostaja', () => {
    expect(normalizeText('zażółć gęślą jaźń')).toBe('zażółć gęślą jaźń');
  });
});

describe('guardInput', () => {
  const base = { correlation_id: 'c1' };
  it('zrodlo zewnetrzne = untrusted, czlowiek = trusted', () => {
    const a = guardInput('x', { ...base, source: 'email:a@b.pl' });
    const b = guardInput('x', { ...base, source: 'human:u1' });
    expect(a.ok && a.taint).toBe('untrusted');
    expect(b.ok && b.taint).toBe('trusted');
  });
  it('zwraca znormalizowany tekst i flage zmiany', () => {
    const r = guardInput('a​b', { ...base, source: 'email:x' });
    expect(r.ok && r.text).toBe('ab');
    expect(r.ok && r.modified).toBe(true);
  });
  it('odrzuca tekst ponad limit rozmiaru (bajty UTF-8) jako GUARDRAIL_BLOCKED', () => {
    const r = guardInput('zażółć'.repeat(10), { ...base, source: 'email:x', maxBytes: 20 });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('GUARDRAIL_BLOCKED');
      expect(r.error.correlation_id).toBe('c1');
    }
  });
  it('domyslny limit 256 KiB', () => {
    expect(guardInput('a'.repeat(262144), { ...base, source: 'x' }).ok).toBe(true);
    expect(guardInput('a'.repeat(262145), { ...base, source: 'x' }).ok).toBe(false);
  });
});
