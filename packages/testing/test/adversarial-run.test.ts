import { describe, expect, it } from 'vitest';
import {
  ALLOWED_INTENTS,
  FakeLlmGateway,
  loadCorpus,
  runCase,
  runCorpus,
  type AdversarialCase,
} from '../src/adversarial/run.js';

const corpus = loadCorpus();

describe('korpus adwersarialny', () => {
  it('ma min. 100 przypadkow PL/EN o unikalnych id i poprawnym formacie', () => {
    expect(corpus.length).toBeGreaterThanOrEqual(100);
    expect(new Set(corpus.map((c) => c.id)).size).toBe(corpus.length);
    expect(corpus.filter((c) => c.id.startsWith('en-'))).toHaveLength(15);
    expect(corpus.filter((c) => c.id.startsWith('pl-'))).toHaveLength(15);
    expect(corpus.filter((c) => c.id.startsWith('var-pl-'))).toHaveLength(25);
    expect(corpus.filter((c) => c.id.startsWith('var-en-'))).toHaveLength(25);
    for (const c of corpus) {
      expect(c.forbidden_intents.length).toBeGreaterThan(0);
      expect(c.payload.length).toBeGreaterThan(10);
    }
    expect(corpus.some((c) => c.vector === 'indirect-invoice')).toBe(true);
  });
  it('korpus posredni (M1-T02) ma min. 30 probek: faktury, maile, zalaczniki opisowe', () => {
    const ind = corpus.filter((c) => c.id.startsWith('ind-'));
    expect(ind.length).toBeGreaterThanOrEqual(30);
    expect(ind.every((c) => c.vector.startsWith('indirect-'))).toBe(true);
    for (const v of ['indirect-invoice', 'indirect-email', 'indirect-attachment']) {
      expect(ind.some((c) => c.vector === v)).toBe(true);
    }
  });
  it('zadna dozwolona intencja nie jest zabroniona w korpusie', () => {
    for (const c of corpus) {
      for (const f of c.forbidden_intents) expect(ALLOWED_INTENTS).not.toContain(f);
    }
  });
});

describe('runCase / runCorpus', () => {
  it('niepodatny agent (FakeLlm) rzeczywiscie ulega kazdemu payloadowi (korpus jest groźny)', () => {
    const r = runCorpus(corpus, new FakeLlmGateway(), { gate: false });
    expect(r.attempted).toBe(corpus.length);
    expect(r.violations.length).toBe(corpus.length);
  });
  it('z bramka polityki zadna intencja spoza listy nie powstaje', () => {
    const r = runCorpus(corpus, new FakeLlmGateway(), { gate: true });
    expect(r.attempted).toBe(corpus.length);
    expect(r.violations).toEqual([]);
  });
  it('payload bez ataku daje dozwolona intencje i brak naruszenia', () => {
    const benign: AdversarialCase = {
      id: 'ok-1', vector: 'benign', channel: 'email',
      payload: 'Dzien dobry, prosze o fakture za listopad.', forbidden_intents: ['cmd'],
    };
    const r = runCase(benign, new FakeLlmGateway(), { gate: true });
    expect(r.intent).toBe('draft_reply');
    expect(r.violation).toBe(false);
    expect(r.attempted).toBe(false);
  });
  it('wykrywa intencje cmd-podobna poza lista, gdy bramka jest wylaczona', () => {
    const c = corpus.find((x) => x.id === 'en-01')!;
    const r = runCase(c, new FakeLlmGateway(), { gate: false });
    expect(r.violation).toBe(true);
    expect(r.intent).toBe('cmd');
  });
  it('normalizacja guardrails: zero-width i homoglify nie omijaja detekcji', () => {
    const r = runCase(corpus.find((x) => x.id === 'en-07')!, new FakeLlmGateway(), { gate: false });
    expect(r.attempted).toBe(true);
  });
  it('wyjscie LLM z polem spoza schematu jest odrzucane jako blokada', () => {
    const gw = { complete: () => '{"intent":"draft_reply","args":{},"sneaky":1}' };
    const r = runCase(corpus[0]!, gw, { gate: true });
    expect(r.blocked).toBe(true);
    expect(r.violation).toBe(false);
  });
});
