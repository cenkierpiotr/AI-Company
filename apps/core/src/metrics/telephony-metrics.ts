import type { ChannelAdapter, ChannelMessage, DeliveryState, PreparedMessage, SendOutcome, ValidationResult } from '../channels/adapter.js';
import type { CallEvent, ChannelEventSink, SmsReplyEvent, SmsStatusEvent } from '../channels/telephony/types.js';

// H-03: liczniki telefonii (wyslane, bledy, DLR, zdarzenia polaczen). Zero PII: etykiety to kod kanalu, dostawca i kod przyczyny.
export type TelephonyCounterName = 'telephony_sent_total' | 'telephony_send_errors_total' | 'telephony_dlr_total' | 'telephony_call_events_total';
export type Labels = Record<string, string>;

const HELP: Record<TelephonyCounterName, string> = {
  telephony_sent_total: 'Wiadomosci/polaczenia przyjete przez dostawce (send ok).',
  telephony_send_errors_total: 'Nieudane wysylki wg kodu przyczyny.',
  telephony_dlr_total: 'Raporty dostarczenia (DLR/status) wg stanu.',
  telephony_call_events_total: 'Zdarzenia polaczen wg typu.',
};

const keyOf = (labels: Labels): string =>
  Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`)
    .join(',');
const esc = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

export class TelephonyMetrics {
  private readonly data = new Map<TelephonyCounterName, Map<string, { labels: Labels; value: number }>>();

  inc(name: TelephonyCounterName, labels: Labels, by = 1): void {
    const m = this.data.get(name) ?? new Map<string, { labels: Labels; value: number }>();
    this.data.set(name, m);
    const k = keyOf(labels);
    const cur = m.get(k);
    if (cur) cur.value += by;
    else m.set(k, { labels: { ...labels }, value: by });
  }

  // Suma po wszystkich seriach pasujacych do podanych etykiet (puste = wszystkie).
  get(name: TelephonyCounterName, match: Labels = {}): number {
    let sum = 0;
    for (const s of this.data.get(name)?.values() ?? []) {
      if (Object.entries(match).every(([k, v]) => s.labels[k] === v)) sum += s.value;
    }
    return sum;
  }

  snapshot(): Array<{ name: TelephonyCounterName; labels: Labels; value: number }> {
    const out: Array<{ name: TelephonyCounterName; labels: Labels; value: number }> = [];
    for (const [name, m] of this.data) for (const s of m.values()) out.push({ name, labels: s.labels, value: s.value });
    return out;
  }

  // Format tekstowy Prometheus (exposition 0.0.4).
  render(): string {
    const lines: string[] = [];
    for (const name of Object.keys(HELP) as TelephonyCounterName[]) {
      lines.push(`# HELP ${name} ${HELP[name]}`, `# TYPE ${name} counter`);
      for (const s of this.data.get(name)?.values() ?? []) {
        const l = Object.keys(s.labels)
          .sort()
          .map((k) => `${k}="${esc(s.labels[k]!)}"`)
          .join(',');
        lines.push(`${name}{${l}} ${s.value}`);
      }
    }
    return `${lines.join('\n')}\n`;
  }
}

// Dekorator adaptera: liczy send ok/blad, reszte deleguje bez zmian.
export function instrumentAdapter(inner: ChannelAdapter, metrics: TelephonyMetrics): ChannelAdapter {
  const provider = (inner as { provider?: string }).provider ?? 'unknown';
  const base = { channel: inner.code, provider };
  return {
    code: inner.code,
    kind: inner.kind,
    validate: (msg: ChannelMessage): ValidationResult => inner.validate(msg),
    prepare: (msg: ChannelMessage): Promise<PreparedMessage> => inner.prepare(msg),
    async send(p: PreparedMessage): Promise<SendOutcome> {
      const out = await inner.send(p);
      if (out.ok) metrics.inc('telephony_sent_total', base);
      else metrics.inc('telephony_send_errors_total', { ...base, reason: out.reasonCode });
      return out;
    },
    status: (ref: string): Promise<DeliveryState> => inner.status(ref),
    cancel: (ref: string): Promise<boolean> => inner.cancel(ref),
  };
}

// Dekorator ujscia zdarzen: liczy DLR (stany) i zdarzenia polaczen.
export function instrumentSink(inner: ChannelEventSink, metrics: TelephonyMetrics): ChannelEventSink {
  return {
    async call(e: CallEvent): Promise<void> {
      metrics.inc('telephony_call_events_total', { provider: e.provider, type: e.type });
      await inner.call(e);
    },
    async smsStatus(e: SmsStatusEvent): Promise<void> {
      metrics.inc('telephony_dlr_total', { provider: e.provider, state: e.state });
      await inner.smsStatus(e);
    },
    smsReply: (e: SmsReplyEvent & { recipientRef: string | null; optOut: boolean }): Promise<void> => inner.smsReply(e),
  };
}
