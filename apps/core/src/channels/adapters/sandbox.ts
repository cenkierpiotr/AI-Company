import type {
  ChannelAdapter,
  ChannelKind,
  ChannelMessage,
  DeliveryState,
  PreparedMessage,
  SendOutcome,
  ValidationResult,
} from '../adapter.js';
import { mapProviderError, type ProviderError } from './provider-error.js';

// Jedno nagranie = jeden wynik wysylki dostawcy (odtwarzane po kolei, potem sukces domyslny).
export type RecordedOutcome = { ok: true; delivery?: DeliveryState } | { ok: false; error: ProviderError };

export interface SandboxOptions {
  code: string;
  kind: ChannelKind;
  // Walidacja ksztaltu tresci specyficzna dla kanalu.
  validateBody: (body: unknown) => ValidationResult;
  // Nagrania odpowiedzi dostawcy; puste = zawsze sukces (fake).
  recording?: readonly RecordedOutcome[] | undefined;
}

// Adapter piaskownicy: zero sieci, zero sekretow. Tryb fake (domyslny) i odtwarzanie nagran.
export class SandboxChannelAdapter implements ChannelAdapter {
  readonly code: string;
  readonly kind: ChannelKind;
  readonly sandbox = true as const;
  private readonly states = new Map<string, DeliveryState>();
  private readonly queue: RecordedOutcome[];
  private counter = 0;

  constructor(private readonly opts: SandboxOptions) {
    this.code = opts.code;
    this.kind = opts.kind;
    this.queue = [...(opts.recording ?? [])];
  }

  validate(msg: ChannelMessage): ValidationResult {
    if (typeof msg.recipientRef !== 'string' || msg.recipientRef.length === 0) {
      return { ok: false, reasonCode: 'recipient_missing' };
    }
    return this.opts.validateBody(msg.body);
  }

  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    return { channel: this.code, recipientRef: msg.recipientRef, payload: msg.body };
  }

  async send(prepared: PreparedMessage): Promise<SendOutcome> {
    if (prepared.channel !== this.code) return { ok: false, reasonCode: 'channel_mismatch' };
    const next: RecordedOutcome = this.queue.shift() ?? { ok: true };
    if (!next.ok) return { ok: false, reasonCode: mapProviderError(next.error) };
    this.counter += 1;
    const ref = `${this.code}-sandbox-${this.counter}`;
    this.states.set(ref, next.delivery ?? 'queued');
    return { ok: true, externalRef: ref };
  }

  async status(externalRef: string): Promise<DeliveryState> {
    return this.states.get(externalRef) ?? 'unknown';
  }

  async cancel(externalRef: string): Promise<boolean> {
    // Anulowac mozna tylko wiadomosc jeszcze w kolejce.
    if (this.states.get(externalRef) !== 'queued') return false;
    this.states.set(externalRef, 'failed');
    return true;
  }
}

export const isNonEmptyString = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export type { ChannelAdapter };
