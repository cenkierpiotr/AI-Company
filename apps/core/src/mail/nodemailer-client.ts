import nodemailer from 'nodemailer';
import type { MailConfig, SmtpClient } from './transport.js';

export interface TransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth?: { user: string; pass: string };
}
export type TransportFactory = (opts: TransportOptions) => { sendMail(m: Record<string, unknown>): Promise<unknown> };

/** Realny klient SMTP (nodemailer). Transport powstaje leniwie, przy pierwszej wysylce; bledy propaguja sie. */
export class NodemailerSmtpClient implements SmtpClient {
  private transport: ReturnType<TransportFactory> | undefined;
  constructor(
    private readonly cfg: MailConfig,
    private readonly factory: TransportFactory = (o) => nodemailer.createTransport(o),
  ) {}

  async deliver(msg: Parameters<SmtpClient['deliver']>[0]): Promise<void> {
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
