import nodemailer from 'nodemailer';

// M4-T03: jedyne miejsce w repo, ktore realnie laczy sie z serwerem SMTP.
// Test statyczny `execute-whitelist.test.ts` pilnuje, ze poza tym pakietem nie ma wywolan wysylki.

export interface TransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
}

export type TransportFactory = (opts: TransportOptions) => {
  sendMail(m: Record<string, unknown>): Promise<unknown>;
};

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string | undefined;
  pass: string | undefined;
}

/** Realny klient SMTP (nodemailer). Transport powstaje leniwie, przy pierwszej wysylce; bledy propaguja sie. */
export class NodemailerSmtpClient {
  private transport: ReturnType<TransportFactory> | undefined;
  constructor(
    private readonly cfg: SmtpConfig,
    private readonly factory: TransportFactory = (o) => nodemailer.createTransport(o),
  ) {}

  async deliver(msg: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
    headers: Record<string, string>;
  }): Promise<void> {
    if (!this.transport) {
      const { host, port, secure, user, pass } = this.cfg;
      this.transport = this.factory({ host, port, secure, ...(user && pass ? { auth: { user, pass } } : {}) });
    }
    await this.transport.sendMail({
      from: msg.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      ...(msg.html ? { html: msg.html } : {}),
      headers: msg.headers,
    });
  }
}
