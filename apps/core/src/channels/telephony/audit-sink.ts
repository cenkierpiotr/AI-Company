import type { AuditSink } from '@acos/contracts';
import type { CallEvent, ChannelEventSink, SmsReplyEvent, SmsStatusEvent } from './types.js';

// Produkcyjne ujscie zdarzen: wylacznie audyt z kodami i identyfikatorami (allowlista meta). Tresc SMS-a, numery
// i identyfikatory dostawcy z wolnym tekstem nie trafiaja do audytu.
const ACTOR = { kind: 'system', id: 'telephony' } as const;
const CODE = /^[a-z0-9_]{1,64}$/;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const code = (s: string | undefined): string => (s && CODE.test(s.toLowerCase()) ? s.toLowerCase() : 'other');

export class AuditEventSink implements ChannelEventSink {
  constructor(private readonly audit: AuditSink) {}

  async call(e: CallEvent): Promise<void> {
    await this.audit.append({
      actor: ACTOR,
      action: 'channel.telephony.call_event',
      meta: {
        target_id: code(e.provider),
        decision: e.type,
        ...(SAFE_ID.test(e.callId) ? { message_id: e.callId } : {}),
        ...(e.cause ? { reason_code: code(e.cause) } : {}),
      },
    });
  }

  async smsStatus(e: SmsStatusEvent): Promise<void> {
    await this.audit.append({
      actor: ACTOR,
      action: 'channel.telephony.sms_status',
      meta: {
        target_id: code(e.provider),
        decision: e.state,
        ...(SAFE_ID.test(e.messageId) ? { message_id: e.messageId } : {}),
        ...(e.errorCode ? { reason_code: code(e.errorCode) } : {}),
      },
    });
  }

  async smsReply(e: SmsReplyEvent & { recipientRef: string | null; optOut: boolean }): Promise<void> {
    await this.audit.append({
      actor: ACTOR,
      action: 'channel.telephony.sms_reply',
      meta: {
        target_id: code(e.provider),
        decision: e.optOut ? 'opt_out' : 'reply',
        ...(e.recipientRef ? { subject_id: e.recipientRef } : {}),
      },
    });
  }
}
