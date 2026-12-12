import { describe, expect, it } from 'vitest';
import { createMailSender } from '../../src/compose.js';
import { NodemailerSmtpClient, type TransportFactory } from '../../src/mail/nodemailer-client.js';
import { mailConfigFromEnv } from '../../src/mail/transport.js';

const cfg = (env: Record<string, string>) => mailConfigFromEnv(env);
const ENV_ON = { MAIL_MODE: 'smtp', MAIL_REAL_DECISION_REF: 'dec:2026-12-01', SMTP_HOST: 'smtp.local', SMTP_PORT: '2525', SMTP_FROM: 'system@x.pl', SMTP_USER: 'u', SMTP_PASS: 'p' };

describe('NodemailerSmtpClient', () => {
  it('buduje transport z konfiguracji i przekazuje wiadomosc', async () => {
    const sent: Record<string, unknown>[] = [];
    let opts: Record<string, unknown> | undefined;
    const factory: TransportFactory = (o) => {
      opts = o as unknown as Record<string, unknown>;
      return { sendMail: async (m) => void sent.push(m as unknown as Record<string, unknown>) };
    };
    const c = new NodemailerSmtpClient(cfg(ENV_ON), factory);
    await c.deliver({ from: 'system@x.pl', to: 'a@b.pl', subject: 's', text: 't', html: '<p>t</p>', headers: { 'X-AI-Generated': 'true' } });
    expect(opts).toMatchObject({ host: 'smtp.local', port: 2525, secure: false, auth: { user: 'u', pass: 'p' } });
    expect(sent[0]).toMatchObject({ from: 'system@x.pl', to: 'a@b.pl', subject: 's', text: 't', html: '<p>t</p>', headers: { 'X-AI-Generated': 'true' } });
  });
  it('bez user/pass nie ustawia auth, bez html nie wysyla pola html', async () => {
    const sent: Record<string, unknown>[] = [];
    let opts: Record<string, unknown> | undefined;
    const c = new NodemailerSmtpClient(cfg({ ...ENV_ON, SMTP_USER: '', SMTP_PASS: '' }), (o) => {
      opts = o as unknown as Record<string, unknown>;
      return { sendMail: async (m) => void sent.push(m as unknown as Record<string, unknown>) };
    });
    await c.deliver({ from: 'f@x.pl', to: 'a@b.pl', subject: 's', text: 't', headers: {} });
    expect(opts).not.toHaveProperty('auth');
    expect(sent[0]).not.toHaveProperty('html');
  });
  it('blad transportu propaguje sie (nie jest polykany)', async () => {
    const c = new NodemailerSmtpClient(cfg(ENV_ON), () => ({
      sendMail: async () => {
        throw new Error('boom');
      },
    }));
    await expect(c.deliver({ from: 'f@x.pl', to: 'a@b.pl', subject: 's', text: 't', headers: {} })).rejects.toThrow('boom');
  });
});

describe('bramka realnej wysylki (flaga + decyzja usera)', () => {
  const never: TransportFactory = () => {
    throw new Error('nie wolno tworzyc transportu');
  };
  it('MAIL_MODE=smtp bez MAIL_REAL_DECISION_REF zostaje w draft', () => {
    const env = { ...ENV_ON, MAIL_REAL_DECISION_REF: '' };
    expect(createMailSender(env, (c) => new NodemailerSmtpClient(c, never)).mode).toBe('draft');
    expect(mailConfigFromEnv(env).mode).toBe('draft');
  });
  it('odrzuca ref z niedozwolonymi znakami', () => {
    expect(mailConfigFromEnv({ ...ENV_ON, MAIL_REAL_DECISION_REF: 'a b;c' }).mode).toBe('draft');
  });
  it('z flaga i decyzja przechodzi na smtp, a transport powstaje leniwie', () => {
    expect(createMailSender(ENV_ON, (c) => new NodemailerSmtpClient(c, never)).mode).toBe('smtp');
  });
  it('domyslnie (pusty env) draft', () => {
    expect(createMailSender({}, (c) => new NodemailerSmtpClient(c, never)).mode).toBe('draft');
  });
});
