import type { Queryable } from '../../safety/counter-store.js';
import type { InMemoryCompliance } from '../compliance.js';
import type { CallEvent, ChannelEventSink, OptOutRecorder, SmsReplyEvent, SmsStatusEvent } from './types.js';

// Ujscie w pamieci (testy/dev). Tresc odpowiedzi SMS nie jest zachowywana: tylko flaga wypisania.
export class InMemoryEventSink implements ChannelEventSink {
  readonly calls: CallEvent[] = [];
  readonly statuses: SmsStatusEvent[] = [];
  readonly replies: Array<Omit<SmsReplyEvent, 'body'> & { recipientRef: string | null; optOut: boolean }> = [];
  async call(e: CallEvent): Promise<void> {
    this.calls.push(e);
  }
  async smsStatus(e: SmsStatusEvent): Promise<void> {
    this.statuses.push(e);
  }
  async smsReply(e: SmsReplyEvent & { recipientRef: string | null; optOut: boolean }): Promise<void> {
    this.replies.push({ provider: e.provider, from: e.from, recipientRef: e.recipientRef, optOut: e.optOut });
  }
}

// Zapis wypisania wprost do rejestru bramki zgodnosci (te same klucze co InMemoryCompliance.isOptedOut).
export class InMemoryOptOutRecorder implements OptOutRecorder {
  constructor(private readonly compliance: InMemoryCompliance) {}
  async record(channel: string, recipientRef: string): Promise<void> {
    this.compliance.optouts.add(`${channel}|${recipientRef}`);
  }
}

export class PgOptOutRecorder implements OptOutRecorder {
  constructor(private readonly db: Queryable) {}
  async record(channel: string, recipientRef: string, reasonCode: string): Promise<void> {
    await this.db.query(
      `INSERT INTO channel_optouts (channel, recipient_ref, reason_code) VALUES ($1, $2, $3) ON CONFLICT (channel, recipient_ref) DO NOTHING`,
      [channel, recipientRef, reasonCode],
    );
  }
}
