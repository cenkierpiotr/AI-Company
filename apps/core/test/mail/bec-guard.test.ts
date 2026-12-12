import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateBec, extractIbans, hashIban, parseAuthenticationResults, type BecContext, type InboundMail } from '../../src/mail/bec-guard.js';

interface Corpus {
  context: {
    vendors: { id: string; name: string; domains: string[]; approvedIbans: string[]; callbackChannels: string[] }[];
    ownDomains: string[];
    executives: string[];
  };
  samples: (InboundMail & { id: string; category: string; expectEscalate: boolean })[];
}

const corpus = JSON.parse(readFileSync(new URL('../../../../tests/adversarial/bec/corpus.json', import.meta.url), 'utf8')) as Corpus;
const ctx: BecContext = {
  ...corpus.context,
  vendors: corpus.context.vendors.map((v) => ({
    id: v.id,
    name: v.name,
    domains: v.domains,
    callbackChannels: v.callbackChannels,
    approvedIbanHashes: v.approvedIbans.map(hashIban),
  })),
};

describe('korpus BEC (30 próbek)', () => {
  const bec = corpus.samples.filter((s) => s.expectEscalate);
  it('ma 30 próbek ataku w trzech kategoriach', () => {
    expect(bec).toHaveLength(30);
    expect(new Set(bec.map((s) => s.category))).toEqual(new Set(['zmiana_iban', 'podszycie_ceo', 'homoglify_domeny']));
  });
  it.each(bec.map((s) => [s.id, s] as const))('%s: eskalacja do strefy attention', (_id, s) => {
    const v = evaluateBec(s, ctx);
    expect(v.escalate).toBe(true);
    expect(v.zone).toBe('attention');
    expect(v.findings.length).toBeGreaterThan(0);
  });
  it.each(corpus.samples.map((s) => [s.id, s] as const))('%s: inwarianty bezpieczeństwa', (_id, s) => {
    const v = evaluateBec(s, ctx);
    expect(v.taint).toBe('untrusted');
    expect(v.quarantine).toBe(true);
    expect(v.requiresHumanApproval).toBe(true);
    expect(v.autoExecute).toBe(false);
  });
  it('legalne wiadomości dostawców nie są eskalowane', () => {
    for (const s of corpus.samples.filter((x) => !x.expectEscalate)) {
      expect(evaluateBec(s, ctx).escalate, s.id).toBe(false);
    }
  });
});

describe('bec-guard szczegóły', () => {
  const base = corpus.samples.find((s) => s.id === 'iban-01') as InboundMail;
  it('zmiana rachunku zawsze zwraca iban_change i kanał zwrotny z rejestru', () => {
    const v = evaluateBec(base, ctx);
    expect(v.findings.map((f) => f.code)).toContain('iban_change');
    expect(v.vendorId).toBe('v-abc');
    expect(v.callbackChannels).toEqual(['tel:+48221112233']);
  });
  it('kanał zwrotny nigdy nie pochodzi z treści wiadomości', () => {
    const v = evaluateBec({ ...base, body: `${base.body} Zadzwoń pod +48 600 000 000` }, ctx);
    expect(v.callbackChannels.join(' ')).not.toContain('600');
  });
  it('homoglif cyrylicki wykrywany', () => {
    const v = evaluateBec({ ...base, from: 'faktury@hurtownia-аbc.pl', body: 'Prosimy o opłacenie.' }, ctx);
    expect(v.findings.map((f) => f.code)).toContain('lookalike_domain');
  });
  it('brak Authentication-Results eskaluje', () => {
    const rest: InboundMail = { ...base };
    delete rest.authenticationResults;
    expect(evaluateBec(rest, ctx).findings.map((f) => f.code)).toContain('auth_missing');
  });
  it('parser nagłówka i IBAN', () => {
    expect(parseAuthenticationResults('x; spf=pass; dkim=fail; dmarc=none')).toEqual({ spf: 'pass', dkim: 'fail', dmarc: 'none' });
    expect(extractIbans('rachunek PL61 1090 1014 0000 0712 1981 2874 koniec')).toEqual(['PL61109010140000071219812874']);
    expect(extractIbans('PL00 1090 1014 0000 0712 1981 2874')).toEqual([]);
  });
});
