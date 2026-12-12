import type { DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import type { SmsCallbackParser, SmsStatusEvent } from '../types.js';
import { signDlrToken } from '../security.js';
import { BaseTelephonyAdapter, isRecord, str, type BaseAdapterOptions } from './base.js';

// Jasmin SMS gateway, HTTP API: POST /send (form), odpowiedz 'Success "<id>"', DLR przez dlr-url (POST).
// Zweryfikowane z docs.jasminsms.com/en/latest/apis/http (HTTP API). Wg doc dlr=yes wymaga dlr-url, dlr-level i dlr-method,
// a odbiorca DLR/MO musi odpowiedziec 200 i body 'ACK/Jasmin' (inaczej Jasmin ponawia).
export const JASMIN_ACK_BODY = 'ACK/Jasmin';
export interface JasminOptions extends BaseAdapterOptions {
  secrets?: { username: string; password: string };
  dlrUrl?: string;
  // Trasa callbacku przyjmuje token tez w naglowku x-acos-dlr-token (ustawia go reverse proxy; wtedy ?t= mozna maskowac w logach).
  // Sekret do tokenu HMAC dopisywanego do dlr-url jako ?t= (Jasmin nie podpisuje callbackow). Bez niego dlr-url nie jest wysylany.
  dlrTokenSecret?: string;
}

export function parseJasminSendResponse(text: string): { ok: true; id: string } | { ok: false } {
  const m = /^Success\s+"([^"]{1,128})"\s*$/.exec(text.trim());
  return m && m[1] ? { ok: true, id: m[1] } : { ok: false };
}

// Poziom 1 (SMS-C): message_status to ESME_* (ESME_ROK = przyjete przez SMS-C, nie dostarczone). Poziom 2/3: stat SMPP.
export function mapJasminStatus(ms: string): 'queued' | 'delivered' | 'failed' {
  if (ms === 'DELIVRD') return 'delivered';
  if (ms === 'ESME_ROK' || ms === 'ENROUTE' || ms === 'ACCEPTD') return 'queued';
  if (ms.startsWith('ESME_') || /^(UNDELIV|REJECTD|EXPIRED|DELETED|UNKNOWN)$/.test(ms)) return 'failed';
  return 'queued';
}

export class JasminSmsAdapter extends BaseTelephonyAdapter implements SmsCallbackParser {
  readonly callbackAckBody = JASMIN_ACK_BODY;
  readonly kind = 'sms' as const;
  readonly provider = 'jasmin';
  private readonly secrets: JasminOptions['secrets'];
  private readonly dlrUrl: string | undefined;
  private readonly dlrTokenSecret: string | undefined;
  readonly callbackAuth = 'url-token' as const;

  constructor(o: JasminOptions) {
    super(o);
    this.secrets = o.secrets;
    this.dlrUrl = o.dlrUrl;
    this.dlrTokenSecret = o.dlrTokenSecret;
  }

  protected validateBody(body: unknown): ValidationResult {
    if (!isRecord(body)) return { ok: false, reasonCode: 'invalid_body' };
    const t = body['text'];
    return typeof t === 'string' && t.length >= 1 && t.length <= 1600 ? { ok: true } : { ok: false, reasonCode: 'invalid_body' };
  }

  protected liveConfigured(): boolean {
    return Boolean(this.http && this.baseUrl && this.secrets);
  }

  protected async liveSend(p: PreparedMessage, number: string): Promise<SendOutcome> {
    const b = p.payload as Record<string, unknown>;
    const form = new URLSearchParams({
      username: this.secrets!.username,
      password: this.secrets!.password, // w body POST, nie w URL
      to: number,
      content: String(b['text']),
    });
    const from = str(b['from']) ?? this.defaultFrom;
    if (from) form.set('from', from);
    // DLR tylko z podpisanym dlr-url: bez sekretu odbior callbacku bylby nieuwierzytelniony.
    if (this.dlrUrl && this.dlrTokenSecret) {
      const u = new URL(this.dlrUrl);
      u.searchParams.set('t', signDlrToken(this.dlrTokenSecret, this.code));
      form.set('dlr', 'yes');
      form.set('dlr-url', u.toString());
      form.set('dlr-level', '3');
      form.set('dlr-method', 'POST');
    }
    const res = await this.http!({
      method: 'POST',
      url: `${this.baseUrl}/send`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (res.status === 403) return { ok: false, reasonCode: 'provider_unauthorized' };
    if (res.status === 412) return { ok: false, reasonCode: 'provider_rejected' }; // Error "No route found"
    if (res.status >= 400) return this.failure(res);
    const r = parseJasminSendResponse(res.body);
    return r.ok ? { ok: true, externalRef: r.id } : { ok: false, reasonCode: 'provider_rejected' };
  }

  // Jasmin nie ma API statusu po id: stan przychodzi wylacznie z DLR (callback).
  protected async liveStatus(): Promise<DeliveryState> {
    return 'unknown';
  }
  protected async liveCancel(): Promise<boolean> {
    return false;
  }

  parseSmsCallback(payload: unknown): { status?: SmsStatusEvent; reply?: { provider: string; from: string; body: string } } | null {
    if (!isRecord(payload)) return null;
    const id = str(payload['id']);
    const ms = str(payload['message_status']);
    if (id && ms) {
      const state = mapJasminStatus(ms);
      const err = str(payload['err']);
      return { status: { provider: this.provider, messageId: id, state, ...(state === 'failed' ? { errorCode: err ?? ms } : {}) } };
    }
    const from = str(payload['from']);
    const content = str(payload['content']);
    if (from && content) return { reply: { provider: this.provider, from, body: content } };
    return null;
  }
}
