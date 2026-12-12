import type { FastifyInstance } from 'fastify';
import type { MetricsSource } from './exposition.js';

// Metryki rdzenia (HTTP, DLQ intencji) w formacie Prometheus. Zero PII: etykiety to metoda, szablon trasy, klasa statusu.
export type CoreCounterName = 'acos_http_requests_total' | 'acos_intent_dlq_total' | 'acos_intent_dlq_errors_total';

const COUNTER_HELP: Record<CoreCounterName, string> = {
  acos_http_requests_total: 'Zadania HTTP wg metody, szablonu trasy i klasy statusu.',
  acos_intent_dlq_total: 'Intencje NATS przekazane do strumienia DLQ po wyczerpaniu prob (reason: max_deliveries, max_redeliveries).',
  acos_intent_dlq_errors_total: 'Nieudane przekazania intencji do DLQ (wiadomosc moze zostac utracona, wymaga uwagi).',
};

export const HTTP_BUCKETS_SECONDS: readonly number[] = [0.005, 0.025, 0.1, 0.5, 1, 2.5, 10];
const MAX_SERIES = 500;

type Labels = Record<string, string>;
const esc = (v: string): string => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const fmt = (labels: Labels): string => {
  const keys = Object.keys(labels).sort();
  return keys.length === 0 ? '' : `{${keys.map((k) => `${k}="${esc(labels[k]!)}"`).join(',')}}`;
};

interface Hist {
  labels: Labels;
  counts: number[];
  sum: number;
  count: number;
}

export class CoreMetrics implements MetricsSource {
  private readonly counters = new Map<CoreCounterName, Map<string, { labels: Labels; value: number }>>();
  private readonly hists = new Map<string, Hist>();

  inc(name: CoreCounterName, labels: Labels = {}, by = 1): void {
    const m = this.counters.get(name) ?? new Map<string, { labels: Labels; value: number }>();
    this.counters.set(name, m);
    const k = fmt(labels);
    const cur = m.get(k);
    if (cur) cur.value += by;
    else if (m.size < MAX_SERIES) m.set(k, { labels: { ...labels }, value: by });
  }

  get(name: CoreCounterName, match: Labels = {}): number {
    let sum = 0;
    for (const s of this.counters.get(name)?.values() ?? []) {
      if (Object.entries(match).every(([k, v]) => s.labels[k] === v)) sum += s.value;
    }
    return sum;
  }

  observeHttp(method: string, route: string, statusCode: number, seconds: number): void {
    this.inc('acos_http_requests_total', { method, route, status: `${Math.floor(statusCode / 100)}xx` });
    const labels = { method, route };
    const k = fmt(labels);
    let h = this.hists.get(k);
    if (!h) {
      if (this.hists.size >= MAX_SERIES) return;
      h = { labels, counts: HTTP_BUCKETS_SECONDS.map(() => 0), sum: 0, count: 0 };
      this.hists.set(k, h);
    }
    const hist = h;
    HTTP_BUCKETS_SECONDS.forEach((b, i) => {
      if (seconds <= b) hist.counts[i]! += 1;
    });
    hist.sum += seconds;
    hist.count += 1;
  }

  render(): string {
    const lines: string[] = [];
    for (const name of Object.keys(COUNTER_HELP) as CoreCounterName[]) {
      lines.push(`# HELP ${name} ${COUNTER_HELP[name]}`, `# TYPE ${name} counter`);
      for (const s of this.counters.get(name)?.values() ?? []) lines.push(`${name}${fmt(s.labels)} ${s.value}`);
    }
    lines.push('# HELP acos_http_request_duration_seconds Czas obslugi zadan HTTP.', '# TYPE acos_http_request_duration_seconds histogram');
    for (const h of this.hists.values()) {
      HTTP_BUCKETS_SECONDS.forEach((b, i) => lines.push(`acos_http_request_duration_seconds_bucket${fmt({ ...h.labels, le: String(b) })} ${h.counts[i]}`));
      lines.push(`acos_http_request_duration_seconds_bucket${fmt({ ...h.labels, le: '+Inf' })} ${h.count}`);
      lines.push(`acos_http_request_duration_seconds_sum${fmt(h.labels)} ${h.sum}`, `acos_http_request_duration_seconds_count${fmt(h.labels)} ${h.count}`);
    }
    lines.push(
      '# HELP acos_process_uptime_seconds Czas dzialania procesu rdzenia.',
      '# TYPE acos_process_uptime_seconds gauge',
      `acos_process_uptime_seconds ${Math.floor(process.uptime())}`,
      '# HELP acos_process_resident_memory_bytes Pamiec rezydentna procesu rdzenia.',
      '# TYPE acos_process_resident_memory_bytes gauge',
      `acos_process_resident_memory_bytes ${process.memoryUsage().rss}`,
    );
    return `${lines.join('\n')}\n`;
  }
}

/** Hook onResponse: licznik i histogram per szablon trasy (nie surowy URL, wiec bez identyfikatorow i PII). */
export function registerHttpMetrics(app: FastifyInstance, metrics: CoreMetrics): void {
  app.addHook('onResponse', (req, reply, done) => {
    const route = req.routeOptions?.url ?? 'unmatched';
    metrics.observeHttp(req.method, route, reply.statusCode, reply.elapsedTime / 1000);
    done();
  });
}
