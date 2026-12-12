import type {
  ChannelAdapter,
  ChannelMessage,
  DeliveryState,
  PreparedMessage,
  SendOutcome,
  ValidationResult,
} from '../adapter.js';

// Decyzja uzytkownika o wlaczeniu realnego dostawcy: flaga ORAZ jawne odniesienie do decyzji.
// Domyslnie nic nie jest wlaczone (brak decyzji = adapter nieaktywny).
export interface RealAdapterDecision {
  enabled: boolean;
  decisionRef?: string;
}

export const REAL_ADAPTERS_OFF: RealAdapterDecision = { enabled: false };

export function isRealAdapterActive(d: RealAdapterDecision | undefined): boolean {
  return d?.enabled === true && typeof d.decisionRef === 'string' && d.decisionRef.length > 0;
}

// Stub realnego dostawcy: wszystkie operacje wysylki odmawiaja kodem technicznym.
export class InactiveRealAdapter implements ChannelAdapter {
  readonly sandbox = false as const;
  constructor(
    readonly code: string,
    readonly kind: ChannelAdapter['kind'],
  ) {}
  validate(): ValidationResult {
    return { ok: false, reasonCode: 'real_adapter_disabled' };
  }
  async prepare(msg: ChannelMessage): Promise<PreparedMessage> {
    return { channel: this.code, recipientRef: msg.recipientRef, payload: null };
  }
  async send(): Promise<SendOutcome> {
    return { ok: false, reasonCode: 'real_adapter_disabled' };
  }
  async status(): Promise<DeliveryState> {
    return 'unknown';
  }
  async cancel(): Promise<boolean> {
    return false;
  }
}

// Wybor adaptera: realny tylko przy aktywnej decyzji; w przeciwnym razie nieaktywny stub.
// Fabryka realnego adaptera jest wolana wylacznie po decyzji (realne polaczenia nie powstaja wczesniej).
export function selectAdapter(
  code: string,
  kind: ChannelAdapter['kind'],
  decision: RealAdapterDecision | undefined,
  realFactory: (() => ChannelAdapter) | undefined,
): ChannelAdapter {
  if (isRealAdapterActive(decision) && realFactory) return realFactory();
  return new InactiveRealAdapter(code, kind);
}
