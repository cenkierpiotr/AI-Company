import { ConnectorApiError, mapHttpError } from '@acos/connector-sdk';
import type { DeliveryState } from '../adapter.js';
import { RealSmsAdapter, type SendRequest, type SmsGatewayDeps } from './sms-common.js';

// K20: Twilio Programmable Messaging. https://www.twilio.com/docs/messaging/api/message-resource (odczyt 2026-12-12).
export const TWILIO_API_VERSION = '2010-04-01';
export const TWILIO_DOCS_URL = 'https://www.twilio.com/docs/messaging/api/message-resource';

export interface TwilioOptions extends SmsGatewayDeps {
  /** Numer nadawcy E.164 albo (alternatywnie) MessagingServiceSid. */
  from?: string;
  messagingServiceSid?: string;
  accountSidSecret?: string;
  authTokenSecret?: string;
}

const STATES: Record<string, DeliveryState> = {
  accepted: 'queued', scheduled: 'queued', queued: 'queued', sending: 'queued', sent: 'queued',
  delivered: 'delivered', read: 'delivered', failed: 'failed', undelivered: 'failed', canceled: 'failed',
};
/** Mapowanie MessageStatus z dokumentacji Twilio; nieznane = unknown. */
export function mapTwilioStatus(s: string): DeliveryState {
  return STATES[s.trim().toLowerCase()] ?? 'unknown';
}

export class TwilioSmsAdapter extends RealSmsAdapter {
  constructor(private readonly o: TwilioOptions) {
    super('sms', 1600, o);
    if (!o.from && !o.messagingServiceSid) throw new Error('Twilio: wymagane from albo messagingServiceSid');
  }

  private async auth(): Promise<{ sid: string; header: string }> {
    const sid = (await this.o.secrets.get(this.o.accountSidSecret ?? 'sms:twilio:account_sid')).toString('utf8');
    const tok = (await this.o.secrets.get(this.o.authTokenSecret ?? 'sms:twilio:auth_token')).toString('utf8');
    return { sid, header: `Basic ${Buffer.from(`${sid}:${tok}`).toString('base64')}` };
  }

  // Twilio nie ma udokumentowanego klucza idempotencji dla Messages: POST nigdy nie jest powtarzany
  // automatycznie; ochrona przed dublem to SmsIdempotencyStore (klucz odbiorca+tresc).
  protected async dispatch(r: SendRequest): Promise<string> {
    const a = await this.auth();
    const p = new URLSearchParams({ To: r.to, Body: r.text });
    if (this.o.messagingServiceSid) p.set('MessagingServiceSid', this.o.messagingServiceSid);
    else p.set('From', this.o.from as string);
    if (this.o.notifyUrl) p.set('StatusCallback', this.o.notifyUrl);
    const x = await this.o.transport.request({
      method: 'POST',
      path: `/${TWILIO_API_VERSION}/Accounts/${a.sid}/Messages.json`,
      headers: { authorization: a.header, 'content-type': 'application/x-www-form-urlencoded' },
      body: p.toString(),
    });
    if (x.status >= 400) {
      const code = Number((safeJson(x.body) as { code?: number } | null)?.code);
      if (code === 21211 || code === 21614) throw Object.assign(new Error('twilio'), { reasonCode: 'provider_invalid_recipient' });
      if (code === 21610) throw Object.assign(new Error('twilio'), { reasonCode: 'recipient_opted_out' });
      throw new ConnectorApiError(mapHttpError('twilio', x.status, x.headers, r.key, 'wysylka SMS'));
    }
    const sid = (safeJson(x.body) as { sid?: string } | null)?.sid;
    if (!sid) throw Object.assign(new Error('twilio_empty'), { reasonCode: 'provider_unknown_error' });
    return sid;
  }

  protected async fetchState(ref: string): Promise<DeliveryState> {
    const a = await this.auth();
    const x = await this.o.transport.request({
      method: 'GET',
      path: `/${TWILIO_API_VERSION}/Accounts/${a.sid}/Messages/${encodeURIComponent(ref)}.json`,
      headers: { authorization: a.header },
    });
    if (x.status >= 400) return 'unknown';
    const s = (safeJson(x.body) as { status?: string } | null)?.status;
    return s ? mapTwilioStatus(s) : 'unknown';
  }

  /** Anulowanie dziala u Twilio tylko dla wiadomosci zaplanowanych; inne zwracaja blad = false. */
  override async cancel(ref: string): Promise<boolean> {
    if (this.mode !== 'execute') return false;
    try {
      const a = await this.auth();
      const x = await this.o.transport.request({
        method: 'POST',
        path: `/${TWILIO_API_VERSION}/Accounts/${a.sid}/Messages/${encodeURIComponent(ref)}.json`,
        headers: { authorization: a.header, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'Status=canceled',
      });
      if (x.status >= 400) return false;
      this.states.set(ref, 'failed');
      return true;
    } catch {
      return false;
    }
  }
}

function safeJson(b: string): unknown {
  try {
    return JSON.parse(b);
  } catch {
    return null;
  }
}

export function createTwilioAdapter(o: TwilioOptions): TwilioSmsAdapter {
  return new TwilioSmsAdapter(o);
}
