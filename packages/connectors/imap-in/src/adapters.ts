/* eslint-disable @typescript-eslint/no-explicit-any -- dynamiczne importy bibliotek bez typow */
// Adaptery do bibliotek imapflow i mailparser (ladowane dynamicznie; instalacja: Z1).
// Dokumentacja: https://imapflow.com/docs/api/imapflow-client/, https://nodemailer.com/extras/mailparser (odczyt 2026-12-12).
import type { ImapSession, ImapSessionFactory, MailboxAccount, MimeParser, ParsedMime } from './types.js';

export class MailparserParser implements MimeParser {
  async parse(source: Uint8Array): Promise<ParsedMime> {
    const { simpleParser } = (await import('mailparser' as string)) as { simpleParser: (s: Uint8Array) => Promise<any> };
    const m = await simpleParser(source);
    const addrs = (v: any): { address: string; name?: string }[] => (v ? (Array.isArray(v) ? v : [v]).flatMap((x: any) => x.value ?? []) : []);
    const from = addrs(m.from)[0] ?? { address: '' };
    return {
      messageId: m.messageId ?? null,
      from: { address: from.address ?? '', ...(from.name ? { name: from.name } : {}) },
      to: addrs(m.to).map((a) => a.address ?? ''),
      subject: m.subject ?? '',
      text: m.text ?? '',
      html: typeof m.html === 'string' ? m.html : null,
      date: m.date ?? null,
      attachments: (m.attachments ?? []).map((a: any) => ({ name: a.filename ?? 'bez-nazwy', mime: a.contentType ?? 'application/octet-stream', bytes: new Uint8Array(a.content) })),
    };
  }
}

export class ImapFlowSessionFactory implements ImapSessionFactory {
  async connect(account: MailboxAccount, password: string): Promise<ImapSession> {
    const { ImapFlow } = (await import('imapflow' as string)) as { ImapFlow: new (o: unknown) => any };
    const client = new ImapFlow({ host: account.host, port: account.port, secure: account.secure, auth: { user: account.username, pass: password }, logger: false });
    try {
      await client.connect();
    } catch (e) {
      if ((e as { authenticationFailed?: boolean }).authenticationFailed) throw Object.assign(new Error('AUTHENTICATIONFAILED'), { code: 'AUTH' });
      throw e;
    }
    let lock: { release(): void } | undefined;
    return {
      async open(folder) {
        lock = await client.getMailboxLock(folder, { readOnly: true });
        return { uidValidity: String(client.mailbox.uidValidity) };
      },
      async *fetchFrom(fromUid) {
        for await (const msg of client.fetch(`${fromUid}:*`, { uid: true, source: true }, { uid: true })) {
          yield { uid: Number(msg.uid), source: new Uint8Array(msg.source) };
        }
      },
      async close() {
        lock?.release();
        await client.logout();
      },
    };
  }
}
