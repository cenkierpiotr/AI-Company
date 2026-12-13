import { createHmac } from 'node:crypto';
import type { SignatureVerifier, VerifiedEvent, VerifyResult, WebhookHeaders } from '../../webhooks/inbound/verifiers/index.js';
import { header, safeEqual } from '../../webhooks/inbound/verifiers/util.js';
import type { ChannelEventSink, RecipientResolver, SmsStatusEvent } from '../telephony/types.js';
import { mapSmsapiStatus, smsapiDlrToken } from './sms-smsapi.js';
import { mapTwilioStatus } from './sms-twilio.js';
import { isSmsStopKeyword, RealSmsAdapter } from './sms-common.js';
import { EVT_SMS_DLR } from '@acos/contracts';
import type { ChannelAdapter } from '../adapter.js';
import type { InboundWebhookRegistry } from '../../webhooks/inbound/handler.js';

// K20: odbior DLR i odpowiedzi SMS przez webhooki K2. Tresc przychodzaca jest nieufna (untrusted).
function params(raw: Buffer): URLSearchParams {
  return new URLSearchParams(raw.toString('utf8'));
}

export interface SmsapiDlrVerifierOptions {
  dlrSecret: string;
  /** Dozwolone IP zrodlowe (SMSAPI publikuje liste) i naglowek, z ktorego je czytamy (np. x-real-ip). */
  allowedIps?: string[];
  ipHeader?: string;
}

/** SMSAPI nie podpisuje callbackow: stala wartosc `k` w notify_url + opcjonalna allowlista IP. rawBody = query/form. */
export class SmsapiDlrVerifier implements SignatureVerifier {
  constructor(private readonly o: SmsapiDlrVerifierOptions) {}
  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const p = params(rawBody);
    const k = p.get('k');
    if (!k) return { ok: false, reason: 'missing_signature' };
    if (!safeEqual(k, smsapiDlrToken(this.o.dlrSecret))) return { ok: false, reason: 'bad_signature' };
    if (this.o.allowedIps && this.o.ipHeader) {
      const ip = header(headers, this.o.ipHeader);
      if (!ip || !this.o.allowedIps.includes(ip.split(',')[0]!.trim())) return { ok: false, reason: 'bad_signature' };
    }
    const id = p.get('MsgId');
    const status = p.get('status_name');
    if (!id || !status) return { ok: false, reason: 'malformed_body' };
    return { ok: true, eventId: `${id}:${status}`, eventType: status };
  }
}

/** Twilio: X-Twilio-Signature = base64(HMAC-SHA1(authToken, URL + posortowane pary nazwa+wartosc)). */
export class TwilioSignatureVerifier implements SignatureVerifier {
  constructor(private readonly o: { authToken: string; url: string }) {}
  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const sig = header(headers, 'x-twilio-signature');
    if (!sig) return { ok: false, reason: 'missing_signature' };
    const p = params(rawBody);
    const keys = [...new Set(p.keys())].sort();
    const data = this.o.url + keys.map((k) => k + (p.getAll(k)[0] ?? '')).join('');
    const expected = createHmac('sha1', this.o.authToken).update(data).digest('base64');
    if (!safeEqual(sig.trim(), expected)) return { ok: false, reason: 'bad_signature' };
    const sid = p.get('MessageSid') ?? p.get('SmsSid');
    if (!sid) return { ok: false, reason: 'malformed_body' };
    const status = p.get('MessageStatus') ?? p.get('SmsStatus') ?? 'received';
    return { ok: true, eventId: `${sid}:${status}`, eventType: status };
  }
}

export function parseSmsapiDlr(rawBody: Buffer): SmsStatusEvent[] {
  const p = params(rawBody);
  const ids = (p.get('MsgId') ?? '').split(',').filter(Boolean);
  const names = (p.get('status_name') ?? '').split(',');
  return ids.map((id, i) => ({ provider: 'smsapi', messageId: id, state: mapSmsapiStatus(names[i] ?? '') }));
}

export function parseTwilioStatus(rawBody: Buffer): SmsStatusEvent | null {
  const p = params(rawBody);
  const sid = p.get('MessageSid') ?? p.get('SmsSid');
  const status = p.get('MessageStatus') ?? p.get('SmsStatus');
  if (!sid || !status) return null;
  const err = p.get('ErrorCode');
  return { provider: 'twilio', messageId: sid, state: mapTwilioStatus(status), ...(err ? { errorCode: err } : {}) };
}

/** Handler dla registerInboundWebhook (K2): DLR SMSAPI -> sink (bez tresci). */
export function smsapiDlrHandler(sink: ChannelEventSink): (e: VerifiedEvent) => Promise<void> {
  return async (e) => {
    for (const ev of parseSmsapiDlr(e.rawBody)) await sink.smsStatus(ev);
  };
}

/** Handler Twilio: status -> smsStatus; odpowiedz (Body+From) -> smsReply z flaga opt-out (STOP). */
export function twilioDlrHandler(sink: ChannelEventSink, resolver: RecipientResolver): (e: VerifiedEvent) => Promise<void> {
  return async (e) => {
    const st = parseTwilioStatus(e.rawBody);
    if (st) return sink.smsStatus(st);
    const p = params(e.rawBody);
    const from = p.get('From');
    const body = p.get('Body');
    if (!from || body === null) return;
    await sink.smsReply({
      provider: 'twilio', from, body, recipientRef: await resolver.refForNumber(from), optOut: isSmsStopKeyword(body),
    });
  };
}

/** Trasy DLR (K2) dla bramki SMS: weryfikator + applyDlr na adapterze (gdy to realna bramka) + opcjonalny sink. */
export interface SmsDlrRoutesOptions {
  registry: InboundWebhookRegistry;
  adapter: ChannelAdapter;
  sink?: ChannelEventSink;
  resolver?: RecipientResolver;
  smsapi?: SmsapiDlrVerifierOptions;
  twilio?: { authToken: string; url: string };
}

function applyTo(adapter: ChannelAdapter, ev: SmsStatusEvent): void {
  if (adapter instanceof RealSmsAdapter) adapter.applyDlr(ev.messageId, ev.state);
}

export function registerSmsDlrRoutes(o: SmsDlrRoutesOptions): void {
  if (o.smsapi) {
    const verifier = new SmsapiDlrVerifier(o.smsapi);
    const sink = o.sink;
    o.registry.register({
      route: 'sms-smsapi', verifier, subject: EVT_SMS_DLR, okText: 'OK', acceptGet: true,
      handler: async (e) => {
        for (const ev of parseSmsapiDlr(e.rawBody)) {
          applyTo(o.adapter, ev);
          if (sink) await sink.smsStatus(ev);
        }
      },
    });
  }
  if (o.twilio) {
    const verifier = new TwilioSignatureVerifier(o.twilio);
    const { sink, resolver } = o;
    o.registry.register({
      route: 'sms-twilio', verifier, subject: EVT_SMS_DLR,
      handler: async (e) => {
        const st = parseTwilioStatus(e.rawBody);
        if (st) applyTo(o.adapter, st);
        if (sink && resolver) await twilioDlrHandler(sink, resolver)(e);
      },
    });
  }
}
