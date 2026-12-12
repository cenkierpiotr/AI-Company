import type { ChannelAdapter, ChannelKind, ChannelMessage, DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../../adapter.js';
import { mapProviderError } from '../../adapters/provider-error.js';
import type { AdapterMode, HttpClient, HttpResponse, RecipientResolver } from '../types.js';

export const E164 = /^\+[1-9]\d{6,14}$/;

export interface BaseAdapterOptions {
  code: string;
  mode?: AdapterMode;
  http?: HttpClient;
  resolver: RecipientResolver;
  baseUrl?: string;
  defaultFrom?: string;
}

// Wspolny szkielet: tryb fake (domyslny, zero sieci), live tylko z jawna konfiguracja i wstrzyknietym klientem HTTP.
export abstract class BaseTelephonyAdapter implements ChannelAdapter {
  readonly code: string;
  abstract readonly kind: ChannelKind;
  abstract readonly provider: string;
  protected readonly mode: AdapterMode;
  protected readonly http: HttpClient | undefined;
  protected readonly resolver: RecipientResolver;
  protected readonly baseUrl: string | undefined;
  protected readonly defaultFrom: string | undefined;
  private counter = 0;
  private readonly fakeStates = new Map<string, DeliveryState>();

  constructor(o: BaseAdapterOptions) {
    this.code = o.code;
    this.mode = o.mode ?? 'fake';
    this.http = o.http;
    this.resolver = o.resolver;
    this.baseUrl = o.baseUrl;
    this.defaultFrom = o.defaultFrom;
  }

  protected abstract validateBody(body: unknown): ValidationResult;
  protected abstract liveSend(prepared: PreparedMessage, number: string): Promise<SendOutcome>;
  protected abstract liveStatus(externalRef: string): Promise<DeliveryState>;
  protected abstract liveCancel(externalRef: string): Promise<boolean>;
  protected abstract liveConfigured(): boolean;

  validate(msg: ChannelMessage): ValidationResult {
    if (typeof msg.recipientRef !== 'string' || msg.recipientRef.trim().length === 0) return { ok: false, reasonCode: 'recipient_missing' };
    return this.validateBody(msg.body);
  }

  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    // Numer nie trafia do draftu: rozwiazywany dopiero w send().
    return { channel: this.code, recipientRef: msg.recipientRef, payload: msg.body, ...(msg.meta ? { meta: msg.meta } : {}) };
  }

  async send(p: PreparedMessage): Promise<SendOutcome> {
    if (p.channel !== this.code) return { ok: false, reasonCode: 'channel_mismatch' };
    if (this.mode === 'fake') {
      this.counter += 1;
      const ref = `${this.code}-fake-${this.counter}`;
      this.fakeStates.set(ref, 'queued');
      return { ok: true, externalRef: ref };
    }
    if (!this.liveConfigured()) return { ok: false, reasonCode: 'adapter_not_configured' };
    try {
      const number = await this.resolver.numberFor(p.recipientRef);
      if (!number) return { ok: false, reasonCode: 'recipient_unresolvable' };
      if (!E164.test(number)) return { ok: false, reasonCode: 'provider_invalid_recipient' };
      return await this.liveSend(p, number);
    } catch {
      return { ok: false, reasonCode: 'adapter_error' };
    }
  }

  async status(ref: string): Promise<DeliveryState> {
    if (this.mode === 'fake') {
      const s = this.fakeStates.get(ref);
      if (s === 'queued') this.fakeStates.set(ref, 'delivered');
      return s ?? 'unknown';
    }
    if (!this.liveConfigured()) return 'unknown';
    try {
      return await this.liveStatus(ref);
    } catch {
      return 'unknown';
    }
  }

  async cancel(ref: string): Promise<boolean> {
    if (this.mode === 'fake') {
      if (this.fakeStates.get(ref) !== 'queued') return false;
      this.fakeStates.set(ref, 'failed');
      return true;
    }
    if (!this.liveConfigured()) return false;
    try {
      return await this.liveCancel(ref);
    } catch {
      return false;
    }
  }

  protected failure(res: HttpResponse): SendOutcome {
    return { ok: false, reasonCode: mapProviderError({ code: String(res.status) }) };
  }
}

export const basicAuth = (user: string, pass: string): string => `Basic ${Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')}`;
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
