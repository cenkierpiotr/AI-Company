import type { MailTransport, OutboundMailParts } from '../outbound/mail-content.js';

/** Dostarczenie gotowej koperty przez SMTP; implementacja wstrzykiwana (w testach fake). */
export interface SmtpClient {
  deliver(msg: { from: string; to: string; subject: string; text: string; html?: string; headers: Record<string, string> }): Promise<void>;
}

export interface MailConfig {
  mode: 'draft' | 'smtp';
  from: string;
  host: string;
  port: number;
  secure: boolean;
  user: string | undefined;
  pass: string | undefined;
}

const DECISION_REF_RE = /^[A-Za-z0-9._:-]{1,128}$/;

/** Konfiguracja wylacznie z env (bez sekretow w repo). Domyslnie tryb draft: nic nie opuszcza systemu. */
export function mailConfigFromEnv(env: Record<string, string | undefined>): MailConfig {
  // Bramka realnej wysylki: flaga MAIL_MODE=smtp ORAZ decyzja usera (MAIL_REAL_DECISION_REF), jak real-gate adapterow.
  const ref = env['MAIL_REAL_DECISION_REF'] ?? '';
  const mode = env['MAIL_MODE'] === 'smtp' && DECISION_REF_RE.test(ref) ? 'smtp' : 'draft';
  const port = Number(env['SMTP_PORT'] ?? '587');
  return {
    mode,
    from: env['SMTP_FROM'] ?? '',
    host: env['SMTP_HOST'] ?? '',
    port: Number.isInteger(port) && port > 0 ? port : 587,
    secure: env['SMTP_SECURE'] === 'true',
    user: env['SMTP_USER'],
    pass: env['SMTP_PASS'],
  };
}

/** Tryb draft: zapamietuje wiadomosc zamiast wysylac. */
export class DraftMailTransport implements MailTransport {
  readonly drafts: OutboundMailParts[] = [];
  async send(m: OutboundMailParts): Promise<void> {
    this.drafts.push(m);
  }
}

export class SmtpMailTransport implements MailTransport {
  constructor(
    private readonly client: SmtpClient,
    private readonly from: string,
  ) {
    if (!from) throw new Error('mail: SMTP_FROM wymagane w trybie smtp');
  }
  async send(m: OutboundMailParts): Promise<void> {
    if (!m.to) throw new Error('mail: brak adresata (to)');
    if (/[\r\n]/.test(m.to) || /[\r\n]/.test(m.subject)) throw new Error('mail: niedozwolone znaki w naglowkach');
    await this.client.deliver({
      from: this.from,
      to: m.to,
      subject: m.subject,
      text: m.text,
      ...(m.html ? { html: m.html } : {}),
      headers: m.headers,
    });
  }
}

/** Wybor transportu: smtp tylko gdy jawnie wlaczony i kompletny, inaczej draft. */
export function createMailTransport(cfg: MailConfig, makeClient: (c: MailConfig) => SmtpClient): MailTransport {
  if (cfg.mode === 'smtp' && cfg.host && cfg.from) return new SmtpMailTransport(makeClient(cfg), cfg.from);
  return new DraftMailTransport();
}
