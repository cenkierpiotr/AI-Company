import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PlRecognizers,
  PresidioPiiDetector,
  detokenize,
  isValidIdCard,
  isValidRegon,
  mergeMatches,
  tokenizeReversible,
  type FetchLike,
  type PiiTokenVault,
} from '../src/index.js';

interface Span {
  kind: string;
  start: number;
  end: number;
}
interface Row {
  id: string;
  text: string;
  spans: Span[];
}

const corpusPath = join(dirname(fileURLToPath(import.meta.url)), '../../testing/pii/pl-corpus.jsonl');
const corpus: Row[] = readFileSync(corpusPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as Row);

describe('korpus PL (dane syntetyczne)', () => {
  it('ma co najmniej 200 zdan i 50 negatywow', () => {
    expect(corpus.length).toBeGreaterThanOrEqual(200);
    expect(corpus.filter((r) => r.spans.length === 0).length).toBeGreaterThanOrEqual(50);
  });
});

describe('metryki PlRecognizers na korpusie', () => {
  it('recall >= 0,95 i precision >= 0,90', () => {
    const det = new PlRecognizers();
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const row of corpus) {
      const found = det.detect(row.text);
      const used = new Set<number>();
      for (const g of row.spans) {
        const i = found.findIndex((f, ix) => !used.has(ix) && f.kind === g.kind && f.start === g.start && f.end === g.end);
        if (i >= 0) {
          used.add(i);
          tp += 1;
        } else fn += 1;
      }
      fp += found.length - used.size;
    }
    expect(tp / (tp + fn)).toBeGreaterThanOrEqual(0.95);
    expect(tp / (tp + fp)).toBeGreaterThanOrEqual(0.9);
  });
});

describe('sumy kontrolne', () => {
  it.each([
    ['REGON 9 ok', '123456785', true],
    ['REGON 9 zla suma', '123456784', false],
    ['REGON 14 ok', '12345678512347', true],
    ['REGON zla dlugosc', '12345', false],
    ['dowod ok', 'ABA300000', true],
    ['dowod zla suma', 'ABA300001', false],
    ['dowod zly format', '12ABC3456', false],
  ])('%s', (_n, v, ok) => {
    expect(v.length === 9 && /^[A-Z]/.test(v) ? isValidIdCard(v) : isValidRegon(v)).toBe(ok);
  });
});

describe('mergeMatches', () => {
  it('przy nakladaniu wygrywa dluzsze', () => {
    const r = mergeMatches([
      { start: 0, end: 5 },
      { start: 3, end: 12 },
      { start: 20, end: 22 },
    ]);
    expect(r).toEqual([
      { start: 3, end: 12 },
      { start: 20, end: 22 },
    ]);
  });
});

describe('PresidioPiiDetector', () => {
  const text = 'Jan Kowalski, PESEL 44051401359.';
  const okFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    json: async () => [{ entity_type: 'PERSON', start: 0, end: 12, score: 0.9 }],
  });

  it('detect (sync) uzywa lokalnych rozpoznawaczy', () => {
    expect(new PresidioPiiDetector().detect(text).map((m) => m.kind)).toEqual(['pesel']);
  });

  it('detectAsync dodaje osoby z NER', async () => {
    const d = new PresidioPiiDetector({ fetchImpl: okFetch });
    expect((await d.detectAsync(text)).map((m) => m.kind)).toEqual(['person', 'pesel']);
    expect(d.lastError).toBeNull();
  });

  it('odrzuca trafienia ponizej progu i spoza zakresu', async () => {
    const f: FetchLike = async () => ({
      ok: true,
      status: 200,
      json: async () => [
        { entity_type: 'PERSON', start: 0, end: 12, score: 0.1 },
        { entity_type: 'PERSON', start: 0, end: 999, score: 0.9 },
      ],
    });
    const r = await new PresidioPiiDetector({ fetchImpl: f }).detectAsync(text);
    expect(r.map((m) => m.kind)).toEqual(['pesel']);
  });

  it.each([
    ['HTTP 500', (async () => ({ ok: false, status: 500, json: async () => ({}) })) as FetchLike],
    ['wyjatek sieci', (async () => { throw new Error('ECONNREFUSED'); }) as FetchLike],
    ['nie lista', (async () => ({ ok: true, status: 200, json: async () => ({}) })) as FetchLike],
  ])('fallback do regex przy awarii: %s', async (_n, f) => {
    const d = new PresidioPiiDetector({ fetchImpl: f });
    const r = await d.detectAsync(text);
    expect(r.map((m) => m.kind)).toEqual(['pesel']);
    expect(d.lastError?.name).toBe('PresidioUnavailableError');
  });
});

class MemVault implements PiiTokenVault {
  rows = new Map<string, string>();
  async write(_s: string, _f: string, value: string) {
    const id = `ref-${this.rows.size + 1}`;
    this.rows.set(id, value);
    return { id };
  }
  async read(id: string) {
    const v = this.rows.get(id);
    if (v === undefined) throw new Error('brak');
    return v;
  }
}

describe('odwracalne maskowanie', () => {
  it('tokenizuje, nie zostawia wartosci jawnych i odwraca', async () => {
    const text = 'PESEL 44051401359 oraz ponownie 44051401359, NIP 5260001246.';
    const matches = new PlRecognizers().detect(text);
    const vault = new MemVault();
    const { text: masked, map } = await tokenizeReversible(text, matches, vault, 'subj-1');
    expect(masked).not.toMatch(/44051401359|5260001246/);
    expect(masked).toContain('[[PII:pesel:1]]');
    expect(Object.keys(map)).toHaveLength(2);
    expect(JSON.stringify(map)).not.toMatch(/44051401359/);
    expect(vault.rows.size).toBe(2);
    expect(await detokenize(masked, map, vault)).toBe(text);
  });
});
