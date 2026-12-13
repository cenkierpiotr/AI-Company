import { createHash } from 'node:crypto';
import {
  ConnectorApiError, TransportError, assertMode, mapHttpError, withRetry,
  type ConnectorMode, type HttpRequest, type HttpTransport, type ModeGates, type SecretStore,
} from '@acos/connector-sdk';
import type { ChannelAdapter, ChannelMessage, DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import type { RecipientResolver } from '../../telephony/types.js';
import { InMemorySmsIdempotency, isSmsStopKeyword, type SmsIdempotencyStore } from '../sms-common.js';

// K21: wspolny szkielet komunikatorow (WhatsApp Cloud API, Telegram). Zero sieci poza wstrzyknietym HttpTransport.
export type MessengerIdempotencyStore = SmsIdempotencyStore;
export { InMemorySmsIdempotency as InMemoryMessengerIdempotency };

export interface MessengerDeps {
  transport: HttpTransport;
  secrets: SecretStore;
  /** numberFor zwraca numer E.164 (WhatsApp) lub chat_id (Telegram); refForNumber odwrotnie. */
  resolver: RecipientResolver;
  mode?: ConnectorMode;
  gates?: ModeGates;
  decisionRef?: string;
  idempotency?: MessengerIdempotencyStore;
  retry?: { maxAttempts: number; baseMs: number; sleep?: (ms: number) => Promise<void> };
}

export type MessengerFailure = Error & { reasonCode: string };
const fail = (reasonCode: string): MessengerFailure => Object.assign(new Error(reasonCode), { reasonCode });

/**
 * Wysylka komunikatora NIE jest idempotentna po stronie dostawcy. Retry wylacznie przy 429 (zadanie
 * odrzucone, nic nie wyslano). Timeout, siec i 5xx NIE sa powtarzane: wiadomosc mogla dojsc, wiec zwracamy blad.
 */
export async function postOnce(
  deps: Pick<MessengerDeps, 'transport' | 'retry'>,
  req: HttpRequest,
  service: string,
  correlationId: string,
  mapBody: (status: number, json: unknown) => { reasonCode?: string; retryAfterSec?: number },
): Promise<unknown> {
  return withRetry(
    async () => {
      let res;
      try {
        res = await deps.transport.request(req);
      } catch (e) {
        const kind = e instanceof TransportError ? e.kind : 'network';
        throw fail(kind === 'timeout' ? 'provider_timeout' : 'provider_unavailable');
      }
      const json = parseJson(res.body);
      if (res.status >= 400) {
        const m = mapBody(res.status, json);
        const headers = { ...res.headers };
        if (m.retryAfterSec !== undefined) headers['retry-after'] = String(m.retryAfterSec);
        const err = new ConnectorApiError(mapHttpError(service, res.status, headers, correlationId, 'wysylka'));
        if (res.status === 429 || m.reasonCode === 'provider_rate_limited') throw err;
        throw fail(m.reasonCode ?? (res.status >= 500 ? 'provider_unavailable' : 'provider_rejected'));
      }
      return json;
    },
    { maxAttempts: deps.retry?.maxAttempts ?? 3, baseMs: deps.retry?.baseMs ?? 200, idempotent: true,
      ...(deps.retry?.sleep ? { sleep: deps.retry.sleep } : {}) },
  ).catch((e: unknown) => {
    if (e instanceof ConnectorApiError) {
      throw fail(e.actionable.code === 'RATE_LIMITED' ? 'provider_rate_limited' : 'provider_unavailable');
    }
    throw e;
  });
}

export function parseJson(b: string): unknown {
  try {
    return JSON.parse(b) as unknown;
  } catch {
    return null;
  }
}

export abstract class RealMessengerAdapter implements ChannelAdapter {
  readonly kind = 'chat' as const;
  readonly sandbox = false as const;
  protected readonly states = new Map<string, DeliveryState>();
  protected readonly idem: MessengerIdempotencyStore;
  protected readonly mode: ConnectorMode;
  private readonly inflight = new Map<string, Promise<SendOutcome>>();

  constructor(readonly code: string, protected readonly d: MessengerDeps) {
    this.mode = d.mode ?? 'draft';
    assertMode('out', this.mode, d.gates);
    if (this.mode === 'execute' && !d.decisionRef) throw new Error('tryb execute wymaga decisionRef');
    this.idem = d.idempotency ?? new InMemorySmsIdempotency();
  }

  protected abstract checkBody(body: unknown): string | null; // kod bledu lub null
  protected abstract dispatch(target: string, payload: unknown, key: string, ref: string): Promise<{ ref: string; state: DeliveryState }>;

  validate(msg: ChannelMessage): ValidationResult {
    if (typeof msg.recipientRef !== 'string' || msg.recipientRef.length === 0) {
      return { ok: false, reasonCode: 'recipient_missing' };
    }
    const bad = this.checkBody(msg.body);
    return bad ? { ok: false, reasonCode: bad } : { ok: true };
  }

  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    return { channel: this.code, recipientRef: msg.recipientRef, payload: msg.body, ...(msg.meta ? { meta: msg.meta } : {}) };
  }

  async send(p: PreparedMessage): Promise<SendOutcome> {
    if (p.channel !== this.code) return { ok: false, reasonCode: 'channel_mismatch' };
    const bad = this.checkBody(p.payload);
    if (bad) return { ok: false, reasonCode: bad };
    if (this.mode !== 'execute') return { ok: false, reasonCode: 'draft_mode' };
    // Klucz: odbiorca + tresc. Powtorzenie tej samej wiadomosci = ten sam externalRef, jeden skutek.
    const key = createHash('sha256').update(`${this.code}|${p.recipientRef}|${JSON.stringify(p.payload)}`).digest('hex').slice(0, 32);
    const prior = await this.idem.get(key);
    if (prior) return { ok: true, externalRef: prior };
    const running = this.inflight.get(key);
    if (running) return running;
    const job = this.sendNew(p, key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, job);
    return job;
  }

  private async sendNew(p: PreparedMessage, key: string): Promise<SendOutcome> {
    const target = await this.d.resolver.numberFor(p.recipientRef);
    if (!target) return { ok: false, reasonCode: 'provider_invalid_recipient' };
    try {
      const r = await this.dispatch(target, p.payload, key, p.recipientRef);
      await this.idem.set(key, r.ref);
      this.states.set(r.ref, r.state);
      return { ok: true, externalRef: r.ref };
    } catch (e) {
      return { ok: false, reasonCode: (e as { reasonCode?: string }).reasonCode ?? 'provider_unknown_error' };
    }
  }

  /** Stan wylacznie z webhooka (applyStatus) lub z odpowiedzi wysylki. */
  async status(ref: string): Promise<DeliveryState> {
    return this.states.get(ref) ?? 'unknown';
  }

  async cancel(_ref: string): Promise<boolean> {
    return false;
  }

  applyStatus(ref: string, state: DeliveryState): void {
    const cur = this.states.get(ref);
    // Stan koncowy nie cofa sie (webhooki Meta moga przyjsc w odwrotnej kolejnosci).
    if (cur === 'delivered' && state === 'queued') return;
    this.states.set(ref, state);
  }
}

export function bodyText(body: unknown): string | null {
  const t = typeof body === 'object' && body !== null ? (body as { text?: unknown }).text : body;
  return typeof t === 'string' && t.trim().length > 0 ? t : null;
}

/** Opt-out w wiadomosciach przychodzacych: slowa SMS + komenda /stop Telegrama. */
export function isMessengerStop(text: string): boolean {
  return isSmsStopKeyword(text) || /^\s*\/(stop|unsubscribe)(@\w+)?\s*$/i.test(text);
}
