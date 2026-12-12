import { describe, expect, it } from 'vitest';
import { MailSender, buildOutboundMail, type OutboundMailParts } from '../../src/outbound/mail-content.js';

describe('buildOutboundMail', () => {
  it('przenosi body_html obok tekstu i naglowek AI', () => {
    const m = buildOutboundMail({ to: 'a@b.pl', subject: 'S', body: 'tekst', body_html: '<p>x</p>', 'X-AI-Generated': 'true' });
    expect(m.html).toBe('<p>x</p>');
    expect(m.text).toBe('tekst');
    expect(m.headers['X-AI-Generated']).toBe('true');
  });
  it('bez body_html wiadomosc jest czysto tekstowa', () => {
    expect(buildOutboundMail({ to: 'a@b.pl', body: 't' }).html).toBeUndefined();
  });
});

describe('MailSender', () => {
  it('wysyla przez transport, brak adresata to blad', async () => {
    const sent: OutboundMailParts[] = [];
    const s = new MailSender({ send: async (m) => void sent.push(m) });
    await s.send({ to: 'a@b.pl', body: 't' });
    expect(sent).toHaveLength(1);
    await expect(s.send({ body: 't' })).rejects.toThrow('brak adresata');
  });
});
