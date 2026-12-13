import { ConnectorApiError, assertMode, type Connector } from '@acos/connector-sdk';
import { createError, type ErrorCode } from '@acos/contracts';
import type {
  ImapCheckpoint, ImapSessionFactory, InboundMail, MailAttachment, MailboxAccount, MailboxPort, MimeParser, SkippedAttachment,
} from './types.js';

export const API_VERSION = 'IMAP4rev1/RFC3501';
export const DOCS_URL = 'https://www.rfc-editor.org/rfc/rfc3501';

export interface MailboxLimits {
  maxMessagesPerPoll?: number;
  maxMessageBytes?: number;
  maxAttachmentBytes?: number;
}
const DEFAULTS = { maxMessagesPerPoll: 100, maxMessageBytes: 25 * 1024 * 1024, maxAttachmentBytes: 10 * 1024 * 1024 };

export interface SecretReader { get(name: string): Promise<Buffer | Uint8Array> }

export interface ImapMailboxOptions {
  sessions: ImapSessionFactory;
  parser: MimeParser;
  secrets: SecretReader;
  limits?: MailboxLimits;
  correlationId?: () => string;
}

/** Mapuje blad polaczenia IMAP na Actionable Error; tresc oryginalnego bledu nie trafia do wyniku. */
export function mapImapError(e: unknown, correlationId: string): ConnectorApiError {
  const msg = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: unknown } | null)?.code;
  let c: ErrorCode;
  let what: string;
  if (code === 'AUTH' || /AUTHENTICATIONFAILED|authentication failed|invalid credentials|login failed/i.test(msg)) {
    c = 'UNAUTHENTICATED'; what = 'odmowa logowania';
  } else if (/\[LIMIT\]|too many (simultaneous )?connections|rate limit|throttl/i.test(msg)) {
    c = 'RATE_LIMITED'; what = 'limit po stronie serwera poczty';
  } else {
    c = 'UNAVAILABLE'; what = 'blad sieci lub serwera poczty';
  }
  return new ConnectorApiError(createError({
    code: c,
    message: `imap-in poll: ${what}`,
    correlation_id: correlationId,
    ...(c === 'RATE_LIMITED' || c === 'UNAVAILABLE' ? { retry_after_ms: 30_000 } : {}),
  }));
}

/** Konektor `in`, tryb `read`: odbior poczty IMAP (skrzynka tylko do odczytu). */
export class ImapMailbox implements Connector, MailboxPort {
  readonly name = 'imap-in';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  private readonly limits: typeof DEFAULTS;

  constructor(private readonly o: ImapMailboxOptions) {
    assertMode(this.direction, this.mode);
    this.limits = { ...DEFAULTS, ...o.limits };
  }

  async poll(account: MailboxAccount, since: ImapCheckpoint | null): Promise<InboundMail[]> {
    const cid = this.o.correlationId?.() ?? `imap-${++this.seq}`;
    let session;
    try {
      const password = Buffer.from(await this.o.secrets.get(account.secretName)).toString('utf8');
      session = await this.o.sessions.connect(account, password);
    } catch (e) {
      throw mapImapError(e, cid);
    }
    try {
      const { uidValidity } = await session.open(account.folder);
      const from = since && since.uidValidity === uidValidity ? since.lastUid + 1 : 1;
      const out: InboundMail[] = [];
      for await (const raw of session.fetchFrom(from)) {
        if (raw.uid < from) continue;
        if (out.length >= this.limits.maxMessagesPerPoll) break;
        out.push(await this.toMail(raw.uid, uidValidity, raw.source));
      }
      return out;
    } catch (e) {
      throw e instanceof ConnectorApiError ? e : mapImapError(e, cid);
    } finally {
      await session.close().catch(() => undefined);
    }
  }

  private async toMail(uid: number, uidValidity: string, source: Uint8Array): Promise<InboundMail> {
    if (source.byteLength > this.limits.maxMessageBytes) {
      return { uid, uidValidity, messageId: null, from: '', to: [], subject: '', text: '', html: null, attachments: [], skippedAttachments: [], receivedAt: new Date(0), taint: 'untrusted', oversize: true };
    }
    const p = await this.o.parser.parse(source);
    const attachments: MailAttachment[] = [];
    const skippedAttachments: SkippedAttachment[] = [];
    for (const a of p.attachments) {
      if (a.bytes.byteLength > this.limits.maxAttachmentBytes) skippedAttachments.push({ name: a.name, mime: a.mime, size: a.bytes.byteLength });
      else attachments.push(a);
    }
    return {
      uid, uidValidity, messageId: p.messageId, from: p.from.address, to: p.to, subject: p.subject,
      text: p.text, html: p.html, attachments, skippedAttachments, receivedAt: p.date ?? new Date(0), taint: 'untrusted', oversize: false,
    };
  }
}

/** Atrapa do testow i trybu draft. */
export class FakeImapInConnector implements Connector, MailboxPort {
  readonly name = 'imap-in';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  constructor(private readonly mails: InboundMail[] = []) {}
  async poll(_account: MailboxAccount, _since: ImapCheckpoint | null): Promise<InboundMail[]> {
    return this.mails;
  }
}
