import type { DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import type { CallEvent, CallEventParser } from '../types.js';
import { BaseTelephonyAdapter, basicAuth, isRecord, str, type BaseAdapterOptions } from './base.js';

// Asterisk ARI (REST): POST /ari/channels (originate), DELETE /ari/channels/{id}, zdarzenia przez webhook/WebSocket-bridge.
// Zweryfikowane z docs.asterisk.org (Channels REST API, Data Models), patrz docs/integrations/telephony-verification.md.
// WebSocket zdarzen (poza zakresem adaptera): GET /ari/events?app=<nazwa>[&subscribeAll=true]&api_key=<user>:<pass> albo naglowek Basic (docs.asterisk.org,
// Getting-Started-with-ARI i Events REST API); app obowiazkowe, wielokrotne po przecinku. Zdarzenia dociera tu przez webhook-bridge.
// Wg ARI parametr 'app' (+appArgs) wyklucza sie z extension/context/priority/label: wysylamy jedno albo drugie.
export interface AriOptions extends BaseAdapterOptions {
  app: string;
  secrets?: { user: string; pass: string };
}

export class AsteriskAriAdapter extends BaseTelephonyAdapter implements CallEventParser {
  readonly kind = 'voice' as const;
  readonly provider = 'asterisk-ari';
  private readonly app: string;
  private readonly secrets: AriOptions['secrets'];

  constructor(o: AriOptions) {
    super(o);
    this.app = o.app;
    this.secrets = o.secrets;
  }

  protected validateBody(body: unknown): ValidationResult {
    if (!isRecord(body)) return { ok: false, reasonCode: 'invalid_body' };
    // Bez aplikacji Stasis wymagany jest cel w dialplanie (extension + context).
    if (!this.app && (!str(body['extension']) || !str(body['context']))) return { ok: false, reasonCode: 'invalid_body' };
    const t = body['endpointTemplate'];
    if (t !== undefined && (typeof t !== 'string' || !/^[A-Za-z]+\/\{number\}$/.test(t))) return { ok: false, reasonCode: 'invalid_body' };
    return { ok: true };
  }

  protected liveConfigured(): boolean {
    return Boolean(this.http && this.baseUrl && this.secrets);
  }

  private auth(): Record<string, string> {
    const s = this.secrets;
    return s ? { Authorization: basicAuth(s.user, s.pass) } : {};
  }

  protected async liveSend(p: PreparedMessage, number: string): Promise<SendOutcome> {
    const b = p.payload as Record<string, unknown>;
    const tpl = str(b['endpointTemplate']) ?? 'PJSIP/{number}';
    const target = this.app
      ? { app: this.app, ...(str(b['appArgs']) ? { appArgs: str(b['appArgs']) } : {}) }
      : { extension: b['extension'], context: b['context'], priority: typeof b['priority'] === 'number' ? b['priority'] : 1 };
    const payload = {
      endpoint: tpl.replace('{number}', number),
      ...target,
      timeout: typeof b['timeoutSec'] === 'number' ? b['timeoutSec'] : 30,
      ...(this.defaultFrom ? { callerId: this.defaultFrom } : {}),
      ...(isRecord(b['variables']) ? { variables: b['variables'] } : {}),
    };
    const res = await this.http!({
      method: 'POST',
      url: `${this.baseUrl}/ari/channels`,
      headers: { ...this.auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 409) return { ok: false, reasonCode: 'provider_rejected' };
    if (res.status !== 200) return this.failure(res);
    const j: unknown = JSON.parse(res.body);
    const id = isRecord(j) ? str(j['id']) : undefined;
    return id ? { ok: true, externalRef: id } : { ok: false, reasonCode: 'provider_unknown_error' };
  }

  protected async liveStatus(ref: string): Promise<DeliveryState> {
    const res = await this.http!({ method: 'GET', url: `${this.baseUrl}/ari/channels/${encodeURIComponent(ref)}`, headers: this.auth() });
    return res.status === 200 ? 'queued' : res.status === 404 ? 'delivered' : 'unknown';
  }

  protected async liveCancel(ref: string): Promise<boolean> {
    const res = await this.http!({ method: 'DELETE', url: `${this.baseUrl}/ari/channels/${encodeURIComponent(ref)}`, headers: this.auth() });
    return res.status === 200 || res.status === 204;
  }

  parseCallEvent(payload: unknown): CallEvent | null {
    if (!isRecord(payload) || !isRecord(payload['channel'])) return null;
    const callId = str(payload['channel']['id']);
    if (!callId) return null;
    switch (payload['type']) {
      // Po originate z 'app' kanal trafia do Stasis dopiero po odebraniu (doc: "When the channel is answered, it will be passed to this Stasis application").
      case 'StasisStart':
        return { provider: this.provider, callId, type: 'answered' };
      case 'ChannelStateChange': {
        const st = payload['channel']['state'];
        if (st === 'Up') return { provider: this.provider, callId, type: 'answered' };
        return st === 'Ringing' || st === 'Ring' ? { provider: this.provider, callId, type: 'ringing' } : null;
      }
      case 'ChannelDestroyed': {
        const cause = str(payload['cause_txt']);
        return { provider: this.provider, callId, type: 'ended', ...(cause ? { cause } : {}) };
      }
      default:
        return null;
    }
  }
}
