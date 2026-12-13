import { EVT_MAIL_RECEIVED } from '@acos/contracts';
// Typy portu odbioru poczty. Dokumentacja: docs/connectors/imap-in.md
export type MailPurpose = 'lead' | 'ticket' | 'invoice';

export interface MailboxAccount {
  id: string;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  /** Nazwa sekretu (haslo aplikacji) w SecretStore. */
  secretName: string;
  folder: string;
  purpose: MailPurpose;
}

export interface ImapCheckpoint {
  uidValidity: string;
  lastUid: number;
}

export interface MailAttachment {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

export interface SkippedAttachment {
  name: string;
  mime: string;
  size: number;
}

export interface InboundMail {
  uid: number;
  uidValidity: string;
  messageId: string | null;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  attachments: MailAttachment[];
  skippedAttachments: SkippedAttachment[];
  receivedAt: Date;
  /** Tresc maila jest zawsze nieufna: do agenta tylko przez guardrails. */
  taint: 'untrusted';
  oversize: boolean;
}

export interface MailboxPort {
  poll(account: MailboxAccount, since: ImapCheckpoint | null): Promise<InboundMail[]>;
}

export interface RawMessage {
  uid: number;
  source: Uint8Array;
}

export interface ParsedMime {
  messageId: string | null;
  from: { address: string; name?: string };
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  date: Date | null;
  attachments: MailAttachment[];
}

export interface MimeParser {
  parse(source: Uint8Array): Promise<ParsedMime>;
}

export interface ImapSession {
  /** Otwiera folder tylko do odczytu. */
  open(folder: string): Promise<{ uidValidity: string }>;
  /** Wiadomosci od UID (wlacznie); serwer moze zwrocic ostatnia wiadomosc dla N:*. */
  fetchFrom(fromUid: number): AsyncIterable<RawMessage>;
  close(): Promise<void>;
}

export interface ImapSessionFactory {
  connect(account: MailboxAccount, password: string): Promise<ImapSession>;
}

export interface MailEvent {
  eventId: string;
  type: typeof EVT_MAIL_RECEIVED;
  accountId: string;
  purpose: MailPurpose;
  taint: 'untrusted';
  uid: number;
  uidValidity: string;
  dedupKey: string;
  messageId: string | null;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string | null;
  receivedAt: string;
  oversize: boolean;
  attachments: { name: string; mime: string; size: number; sha256: string }[];
  skippedAttachments: SkippedAttachment[];
  correlationId: string;
}

export interface MailEventSink {
  publish(evt: MailEvent): Promise<void>;
}

export interface ImapCheckpointStore {
  get(accountId: string): Promise<ImapCheckpoint | null>;
  put(accountId: string, cp: ImapCheckpoint): Promise<void>;
}
