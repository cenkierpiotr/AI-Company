import type { DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import type { CallEvent, CallEventParser } from '../types.js';
import { BaseTelephonyAdapter, E164, basicAuth, isRecord, str, type BaseAdapterOptions } from './base.js';

// FreeSWITCH: mod_xml_rpc (HTTP /api/<cmd>?<args>) albo klient ESL (adapters/freeswitch-esl.ts, wpiety z env w from-env.ts).
// Zweryfikowane z developer.signalwire.com/freeswitch (mod_xml_rpc, cli-and-api, events-catalog), patrz docs/integrations/telephony-verification.md.
// Format odpowiedzi (zrodlo: signalwire/freeswitch src/mod/applications/mod_commands/mod_commands.c): originate sukces '+OK <uuid>\n', blad '-ERR <CAUSE>\n'
// (np. NO_ANSWER, USER_BUSY); uuid_exists zwraca same 'true'/'false' bez nowej linii.
export interface EslClient {
  api(command: string): Promise<string>;
}
export interface FreeSwitchOptions extends BaseAdapterOptions {
  secrets?: { user: string; pass: string };
  esl?: EslClient;
  gateway?: string;
}

const SAFE_TOKEN = /^[A-Za-z0-9_.+-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Blokada wstrzykniec do komend ESL: tylko wąska lista znakow.
export function buildOriginateCommand(gateway: string, number: string, callerId: string): string {
  if (!SAFE_TOKEN.test(gateway) || !SAFE_TOKEN.test(callerId) || !E164.test(number)) throw new Error('esl_injection_blocked');
  return `originate {origination_caller_id_number=${callerId},ignore_early_media=true}sofia/gateway/${gateway}/${number} &park`;
}

export class FreeSwitchAdapter extends BaseTelephonyAdapter implements CallEventParser {
  readonly kind = 'voice' as const;
  readonly provider = 'freeswitch';
  private readonly secrets: FreeSwitchOptions['secrets'];
  private readonly esl: EslClient | undefined;
  private readonly gateway: string;

  constructor(o: FreeSwitchOptions) {
    super(o);
    this.secrets = o.secrets;
    this.esl = o.esl;
    this.gateway = o.gateway ?? 'default';
  }

  protected validateBody(body: unknown): ValidationResult {
    if (!isRecord(body)) return { ok: false, reasonCode: 'invalid_body' };
    for (const k of ['gateway', 'callerId']) {
      const v = body[k];
      if (v !== undefined && (typeof v !== 'string' || !SAFE_TOKEN.test(v))) return { ok: false, reasonCode: 'invalid_body' };
    }
    return { ok: true };
  }

  protected liveConfigured(): boolean {
    return Boolean(this.esl ?? (this.http && this.baseUrl && this.secrets));
  }

  // Zwraca odpowiedz tekstowa komendy (ESL lub HTTP); wyjatek/odpowiedz != 200 => null.
  private async api(cmd: string, args: string): Promise<string | null> {
    if (this.esl) return this.esl.api(args ? `${cmd} ${args}` : cmd);
    const s = this.secrets!;
    const res = await this.http!({
      method: 'GET',
      url: `${this.baseUrl}/api/${cmd}?${encodeURIComponent(args)}`,
      headers: { Authorization: basicAuth(s.user, s.pass) },
    });
    return res.status === 200 ? res.body.trim() : null;
  }

  protected async liveSend(p: PreparedMessage, number: string): Promise<SendOutcome> {
    const b = p.payload as Record<string, unknown>;
    const callerId = str(b['callerId']) ?? this.defaultFrom ?? 'acos';
    const full = buildOriginateCommand(str(b['gateway']) ?? this.gateway, number, callerId);
    const out = await this.api('originate', full.slice('originate '.length));
    if (out === null) return { ok: false, reasonCode: 'provider_unavailable' };
    const m = /^\+OK\s+(\S+)/.exec(out);
    return m && m[1] && UUID.test(m[1]) ? { ok: true, externalRef: m[1] } : { ok: false, reasonCode: 'provider_rejected' };
  }

  protected async liveStatus(ref: string): Promise<DeliveryState> {
    if (!UUID.test(ref)) return 'unknown';
    const out = await this.api('uuid_exists', ref);
    return out === 'true' ? 'queued' : out === 'false' ? 'delivered' : 'unknown';
  }

  protected async liveCancel(ref: string): Promise<boolean> {
    if (!UUID.test(ref)) return false;
    const out = await this.api('uuid_kill', ref);
    return out !== null && out.startsWith('+OK');
  }

  parseCallEvent(payload: unknown): CallEvent | null {
    if (!isRecord(payload)) return null;
    const callId = str(payload['Unique-ID']);
    if (!callId) return null;
    switch (payload['Event-Name']) {
      case 'CHANNEL_PROGRESS':
      case 'CHANNEL_PROGRESS_MEDIA':
        return { provider: this.provider, callId, type: 'ringing' };
      case 'CHANNEL_ANSWER':
        return { provider: this.provider, callId, type: 'answered' };
      case 'CHANNEL_HANGUP_COMPLETE': {
        const cause = str(payload['Hangup-Cause']);
        return { provider: this.provider, callId, type: 'ended', ...(cause ? { cause } : {}) };
      }
      default:
        return null;
    }
  }
}
