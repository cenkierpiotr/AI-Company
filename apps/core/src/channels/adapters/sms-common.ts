import { createHash } from 'node:crypto';
import { ConnectorApiError, assertMode, type ConnectorMode, type HttpTransport, type ModeGates, type SecretStore } from '@acos/connector-sdk';
import type {
  ChannelAdapter,
  ChannelMessage,
  DeliveryState,
  PreparedMessage,
  SendOutcome,
  ValidationResult,
} from '../adapter.js';
import type { RecipientResolver } from '../telephony/types.js';

// K20: wspolny szkielet bramki SMS (SMSAPI, Twilio). Zero sieci poza wstrzyknietym HttpTransport.
export const E164 = /^\+[1-9]\d{6,14}$/;

/** Magazyn kluczy idempotencji (klucz -> externalRef). Domyslnie pamiec; Z1 moze podac wersje trwala (Pg). */
export interface SmsIdempotencyStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, externalRef: string): Promise<void>;
}

export class InMemorySmsIdempotency implements SmsIdempotencyStore {
  private readonly m = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.m.get(key);
  }
  async set(key: string, ref: string): Promise<void> {
    this.m.set(key, ref);
  }
}

export interface SmsGatewayDeps {
  transport: HttpTransport;
  secrets: SecretStore;
  resolver: RecipientResolver;
  /** Tryb: draft (domyslny) nic nie wysyla; execute wymaga bramki i decisionRef (assertMode). */
  mode?: ConnectorMode;
  gates?: ModeGates;
  decisionRef?: string;
  /** Publiczny URL odbioru DLR (K2, trasa rejestrowana w Z1). */
  notifyUrl?: string;
  idempotency?: SmsIdempotencyStore;
}

export type SendRequest = { to: string; text: string; key: string };

export function bodyText(body: unknown): string | null {
  const t = typeof body === 'object' && body !== null ? (body as { text?: unknown }).text : body;
  return typeof t === 'string' && t.trim().length > 0 ? t : null;
}

export function failureCode(e: unknown): string {
  if (e instanceof ConnectorApiError) {
    switch (e.actionable.code) {
      case 'RATE_LIMITED':
        return 'provider_rate_limited';
      case 'UNAVAILABLE':
        return 'provider_unavailable';
      case 'UNAUTHENTICATED':
      case 'FORBIDDEN':
        return 'provider_unauthorized';
      case 'VALIDATION_FAILED':
        return 'provider_rejected';
      default:
        return 'provider_unknown_error';
    }
  }
  const kind = (e as { kind?: string } | null)?.kind;
  if (kind === 'timeout') return 'provider_timeout';
  if (kind === 'network') return 'provider_unavailable';
  return 'provider_unknown_error';
}

export abstract class RealSmsAdapter implements ChannelAdapter {
  readonly kind = 'sms' as const;
  readonly sandbox = false as const;
  protected readonly states = new Map<string, DeliveryState>();
  protected readonly idem: SmsIdempotencyStore;
  protected readonly mode: ConnectorMode;

  constructor(
    readonly code: string,
    protected readonly maxChars: number,
    protected readonly d: SmsGatewayDeps,
  ) {
    this.mode = d.mode ?? 'draft';
    assertMode('out', this.mode, d.gates);
    if (this.mode === 'execute' && !d.decisionRef) {
      throw new Error('tryb execute wymaga decisionRef');
    }
    this.idem = d.idempotency ?? new InMemorySmsIdempotency();
  }

  protected abstract dispatch(r: SendRequest): Promise<string>;
  protected abstract fetchState(ref: string): Promise<DeliveryState>;

  validate(msg: ChannelMessage): ValidationResult {
    if (typeof msg.recipientRef !== 'string' || msg.recipientRef.length === 0) {
      return { ok: false, reasonCode: 'recipient_missing' };
    }
    const t = bodyText(msg.body);
    if (t === null || t.length > this.maxChars) return { ok: false, reasonCode: 'sms_body_invalid' };
    return { ok: true };
  }

  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    const t = bodyText(msg.body);
    return { channel: this.code, recipientRef: msg.recipientRef, payload: t, ...(msg.meta ? { meta: msg.meta } : {}) };
  }

  async send(p: PreparedMessage): Promise<SendOutcome> {
    if (p.channel !== this.code) return { ok: false, reasonCode: 'channel_mismatch' };
    if (typeof p.payload !== 'string' || p.payload.length === 0 || p.payload.length > this.maxChars) {
      return { ok: false, reasonCode: 'sms_body_invalid' };
    }
    if (this.mode !== 'execute') return { ok: false, reasonCode: 'draft_mode' };
    // Klucz idempotencji: odbiorca + tresc. Ponowienie tej samej wiadomosci = ten sam externalRef, jeden skutek.
    const key = createHash('sha256').update(`${this.code}|${p.recipientRef}|${p.payload}`).digest('hex').slice(0, 32);
    const prior = await this.idem.get(key);
    if (prior) return { ok: true, externalRef: prior };
    const number = await this.d.resolver.numberFor(p.recipientRef);
    if (!number || !E164.test(number)) return { ok: false, reasonCode: 'provider_invalid_recipient' };
    try {
      const ref = await this.dispatch({ to: number, text: p.payload, key });
      await this.idem.set(key, ref);
      this.states.set(ref, 'queued');
      return { ok: true, externalRef: ref };
    } catch (e) {
      const code = (e as { reasonCode?: string }).reasonCode;
      return { ok: false, reasonCode: code ?? failureCode(e) };
    }
  }

  /** Stan z DLR (webhook K2) ma pierwszenstwo; bez niego zapytanie do dostawcy, jesli wspierane. */
  async status(ref: string): Promise<DeliveryState> {
    const known = this.states.get(ref);
    if (known && known !== 'queued') return known;
    if (!known && this.mode !== 'execute') return 'unknown';
    try {
      const s = await this.fetchState(ref);
      if (s !== 'unknown') this.states.set(ref, s);
      return s === 'unknown' ? (known ?? 'unknown') : s;
    } catch {
      return known ?? 'unknown';
    }
  }

  async cancel(_ref: string): Promise<boolean> {
    return false;
  }

  /** Wywolywane przez handler DLR po weryfikacji podpisu. */
  applyDlr(ref: string, state: DeliveryState): void {
    this.states.set(ref, state);
  }
}

/** Slowa opt-out w SMS-ach przychodzacych (Twilio obsluguje STOP po swojej stronie, SMSAPI nie). */
const STOP = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|wypisz|rezygnuj[ea]?|nie chc[ea]?)\s*[.!]?\s*$/i;
export function isSmsStopKeyword(text: string): boolean {
  return STOP.test(text);
}
