import { describe, expect, it } from 'vitest';
import { buildEffectPreview } from '../src/inbox/effect-preview.js';

const EMAIL = { to: ['anna@example.com'], subject: 'Re: Oferta', body: 'Dzień dobry' };

describe('buildEffectPreview (deterministyczny, z intencji, bez LLM)', () => {
  it('e-mail: akcja, odbiorcy, dane, zasięg, odwracalność', () => {
    const p = buildEffectPreview('intent.email.draft_reply', EMAIL);
    expect(p.action).toMatch(/e-mail/i);
    expect(p.recipients).toEqual(['anna@example.com']);
    expect(p.data).toContain('Temat: Re: Oferta');
    expect(p.data.join('|')).toMatch(/Treść wiadomości \(11 znaków\)/);
    expect(p.blastRadius).toMatch(/1 odbiorca zewnętrzny/);
    expect(p.reversibility).toMatch(/Nieodwracalne/);
  });
  it('wielu odbiorców (Do + DW) zwiększa blast radius', () => {
    const p = buildEffectPreview('intent.email.draft_new', { to: ['a@x.pl', 'b@x.pl'], cc: ['c@x.pl'], subject: 'S', body: 'T' });
    expect(p.recipients).toEqual(['a@x.pl', 'b@x.pl', 'c@x.pl']);
    expect(p.blastRadius).toMatch(/3 odbiorców/);
  });
  it('płatność: kwota i rachunek w danych, zasięg finansowy', () => {
    const p = buildEffectPreview('intent.payment.prepare', {
      recipient: 'ACME Sp. z o.o.',
      iban: 'PL61109010140000071219812874',
      amount: 1250.5,
      currency: 'PLN',
      title: 'Faktura',
    });
    expect(p.recipients).toEqual(['ACME Sp. z o.o.']);
    expect(p.data).toContain('Kwota: 1250.50 PLN');
    expect(p.data).toContain('IBAN: PL61109010140000071219812874');
    expect(p.blastRadius).toMatch(/finansow/i);
    expect(p.reversibility).toMatch(/Nieodwracalne/);
  });
  it('zadanie: wewnętrzne, odwracalne, bez odbiorców', () => {
    const p = buildEffectPreview('intent.task.create', { title: 'T', description: 'D' });
    expect(p.recipients).toEqual([]);
    expect(p.blastRadius).toMatch(/wewnętrzn/i);
    expect(p.reversibility).toMatch(/Odwracalne/);
  });
  it('typ nieznany: jawnie oznaczony jako nieznany skutek', () => {
    const p = buildEffectPreview('intent.x.y', { a: 1 });
    expect(p.action).toContain('intent.x.y');
    expect(p.blastRadius).toMatch(/nieznany/i);
  });
  it('deterministyczny i bez efektów ubocznych na wejściu', () => {
    const input = structuredClone(EMAIL);
    const a = buildEffectPreview('intent.email.draft_reply', input);
    const b = buildEffectPreview('intent.email.draft_reply', input);
    expect(a).toEqual(b);
    expect(input).toEqual(EMAIL);
  });
  it('odporny na brakujące pola', () => {
    expect(() => buildEffectPreview('intent.email.draft_reply', {})).not.toThrow();
    expect(buildEffectPreview('intent.email.draft_reply', {}).recipients).toEqual([]);
  });
});
