import { createHmac } from 'node:crypto';
import type { Clock } from '@acos/contracts';
import { signWebhook } from '../security.js';
import type { DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import type { CallEvent, CallEventParser, SmsCallbackParser, SmsStatusEvent } from '../types.js';
import { BaseTelephonyAdapter, isRecord, str, type BaseAdapterOptions } from './base.js';

// Generyczny adapter HTTP/JSON: POST {baseUrl}{path} {to, message, from}, Bearer i/lub podpis HMAC w X-Signature.
export interface GenericHttpOptions extends BaseAdapterOptions {
  kind: 'sms' | 'voice' | 'webhook';
  path: string;
  secrets?: { bearer?: string; hmacSecret?: string };
  // Zegar do znacznika czasu podpisu (anty-replay). Bez zegara podpis obejmuje tylko body (tryb zgodnosci).
  clock?: Clock;
}

const CALL_TYPES = ['ringing', 'answered', 'ended', 'failed'] as const;

export class GenericHttpAdapter extends BaseTelephonyAdapter implements SmsCallbackParser, CallEventParser {
  readonly kind: 'sms' | 'voice' | 'webhook';
  readonly provider = 'generic-http';
  private readonly path: string;
  private readonly secrets: GenericHttpOptions['secrets'];
  private readonly clock: Clock | undefined;

  constructor(o: GenericHttpOptions) {
    super(o);
    this.kind = o.kind;
    this.path = o.path;
    this.secrets = o.secrets;
    this.clock = o.clock;
  }

  protected validateBody(body: unknown): ValidationResult {
    if (!isRecord(body)) return { ok: false, reasonCode: 'invalid_body' };
    if (this.kind === 'sms') {
      const t = body['text'];
      if (typeof t !== 'string' || t.length < 1 || t.length > 1600) return { ok: false, reasonCode: 'invalid_body' };
    }
    return { ok: true };
  }

  protected liveConfigured(): boolean {
    return Boolean(this.http && this.baseUrl && this.path.startsWith('/') && (this.secrets?.bearer || this.secrets?.hmacSecret));
  }

  protected async liveSend(p: PreparedMessage, number: string): Promise<SendOutcome> {
    const body = JSON.stringify({ to: number, message: p.payload, ...(this.defaultFrom ? { from: this.defaultFrom } : {}) });
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.secrets?.bearer) headers['Authorization'] = `Bearer ${this.secrets.bearer}`;
    if (this.secrets?.hmacSecret) {
      // Ten sam schemat co verifyWebhook: HMAC-SHA256 nad `${timestamp}.${body}` (hex), znacznik w sekundach.
      if (this.clock) {
        const ts = String(Math.floor(this.clock.nowMs() / 1000));
        headers['X-Signature'] = signWebhook(this.secrets.hmacSecret, ts, body);
        headers['X-Timestamp'] = ts;
      } else {
        headers['X-Signature'] = createHmac('sha256', this.secrets.hmacSecret).update(body, 'utf8').digest('hex');
      }
    }
    const res = await this.http!({ method: 'POST', url: `${this.baseUrl}${this.path}`, headers, body });
    if (res.status >= 300) return this.failure(res);
    let id: string | undefined;
    try {
      const j: unknown = JSON.parse(res.body);
      id = isRecord(j) ? str(j['id']) : undefined;
    } catch {
      id = undefined;
    }
    return id ? { ok: true, externalRef: id } : { ok: false, reasonCode: 'provider_unknown_error' };
  }

  protected async liveStatus(): Promise<DeliveryState> {
    return 'unknown';
  }
  protected async liveCancel(): Promise<boolean> {
    return false;
  }

  parseSmsCallback(payload: unknown): { status?: SmsStatusEvent; reply?: { provider: string; from: string; body: string } } | null {
    if (!isRecord(payload)) return null;
    if (payload['event'] === 'status') {
      const id = str(payload['id']);
      const s = payload['state'];
      if (!id || (s !== 'queued' && s !== 'delivered' && s !== 'failed')) return null;
      const err = str(payload['errorCode']);
      return { status: { provider: this.provider, messageId: id, state: s, ...(err ? { errorCode: err } : {}) } };
    }
    if (payload['event'] === 'reply') {
      const from = str(payload['from']);
      const body = str(payload['body']);
      return from && body ? { reply: { provider: this.provider, from, body } } : null;
    }
    return null;
  }

  parseCallEvent(payload: unknown): CallEvent | null {
    if (!isRecord(payload) || payload['event'] !== 'call') return null;
    const callId = str(payload['id']);
    const type = CALL_TYPES.find((t) => t === payload['type']);
    if (!callId || !type) return null;
    const cause = str(payload['cause']);
    return { provider: this.provider, callId, type, ...(cause ? { cause } : {}) };
  }
}
