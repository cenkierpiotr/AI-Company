import { EVT_MAIL_RECEIVED } from '@acos/contracts';
import { createHash } from 'node:crypto';
import { isConnectorEnabled, isWithinPollingWindow } from '@acos/connector-sdk';
import { connectorManifest } from './manifest.js';
import type {
  ImapCheckpoint, ImapCheckpointStore, InboundMail, MailEvent, MailEventSink, MailboxAccount, MailboxPort,
} from './types.js';

export class InMemoryImapCheckpointStore implements ImapCheckpointStore {
  private readonly rows = new Map<string, ImapCheckpoint>();
  async get(id: string): Promise<ImapCheckpoint | null> { return this.rows.get(id) ?? null; }
  async put(id: string, cp: ImapCheckpoint): Promise<void> { this.rows.set(id, cp); }
}

export interface PgLike { query(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

/** Checkpoint w Postgresie (migracja 0605_imap_checkpoints.sql); zapis monotoniczny w obrebie UIDVALIDITY. */
export class PgImapCheckpointStore implements ImapCheckpointStore {
  constructor(private readonly db: PgLike) {}
  async get(id: string): Promise<ImapCheckpoint | null> {
    const r = await this.db.query('SELECT uid_validity, last_uid FROM imap_checkpoints WHERE account_id = $1', [id]);
    const row = r.rows[0];
    return row ? { uidValidity: String(row.uid_validity), lastUid: Number(row.last_uid) } : null;
  }
  async put(id: string, cp: ImapCheckpoint): Promise<void> {
    await this.db.query(
      `INSERT INTO imap_checkpoints (account_id, uid_validity, last_uid, updated_at) VALUES ($1, $2, $3, now())
ON CONFLICT (account_id) DO UPDATE SET uid_validity = EXCLUDED.uid_validity, last_uid = EXCLUDED.last_uid, updated_at = now()
WHERE imap_checkpoints.uid_validity <> EXCLUDED.uid_validity OR imap_checkpoints.last_uid < EXCLUDED.last_uid`,
      [id, cp.uidValidity, cp.lastUid],
    );
  }
}

export interface ImapPollerOptions {
  port: MailboxPort;
  store: ImapCheckpointStore;
  sink: MailEventSink;
  env: Record<string, string | undefined>;
  correlationId?: () => string;
}

export type RunResult = { skipped: 'disabled' | 'window' } | { polled: number; published: number; failed: number };

const toEvent = (account: MailboxAccount, m: InboundMail, correlationId: string): MailEvent => ({
  eventId: `mail:${account.id}:${m.uidValidity}:${m.uid}`,
  type: EVT_MAIL_RECEIVED,
  accountId: account.id,
  purpose: account.purpose,
  taint: 'untrusted',
  uid: m.uid,
  uidValidity: m.uidValidity,
  dedupKey: m.messageId ?? `${account.id}:${m.uidValidity}:${m.uid}`,
  messageId: m.messageId,
  from: m.from,
  to: m.to,
  subject: m.subject,
  text: m.text,
  html: m.html,
  receivedAt: m.receivedAt.toISOString(),
  oversize: m.oversize,
  attachments: m.attachments.map((a) => ({ name: a.name, mime: a.mime, size: a.bytes.byteLength, sha256: createHash('sha256').update(a.bytes).digest('hex') })),
  skippedAttachments: m.skippedAttachments,
  correlationId,
});

/** Petla odbioru: flaga, okno dzienne, checkpoint po publikacji (at-least-once + dedup po eventId). */
export class ImapPoller {
  private seq = 0;
  constructor(private readonly o: ImapPollerOptions) {}

  async runOnce(accounts: MailboxAccount[], now: Date): Promise<RunResult> {
    if (!isConnectorEnabled(connectorManifest, this.o.env)) return { skipped: 'disabled' };
    if (!isWithinPollingWindow(now)) return { skipped: 'window' };
    let published = 0;
    let failed = 0;
    for (const acc of accounts) {
      try {
        const cid = this.o.correlationId?.() ?? `imap-poll-${++this.seq}`;
        const mails = await this.o.port.poll(acc, await this.o.store.get(acc.id));
        for (const m of mails) {
          await this.o.sink.publish(toEvent(acc, m, cid));
          published++;
        }
        const last = mails[mails.length - 1];
        if (last) await this.o.store.put(acc.id, { uidValidity: last.uidValidity, lastUid: Math.max(...mails.map((m) => m.uid)) });
      } catch {
        failed++;
      }
    }
    return { polled: accounts.length, published, failed };
  }
}

/** Adapter dla istniejacego p2p/ingest/imap.ts (ingestImapMessage) bez zmiany jego API. */
export const invoiceIngestArgs = (account: MailboxAccount, m: InboundMail): { bodyText: string; messageRef: string } => ({
  bodyText: m.text,
  messageRef: `imap:${account.id}:${m.uidValidity}:${m.uid}`,
});
