import type { AuditSink, Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import { parseAllowedHosts } from './allowlist.js';
import { WebhookService } from './service.js';
import { PgWebhookStore, type WebhookStore } from './store.js';
import { FetchWebhookTransport, type WebhookTransport } from './transport.js';

type Env = Record<string, string | undefined>;

/** Modul domyslnie WYLACZONY: tylko jawne ACOS_WEBHOOKS_ENABLED=1. Tryb live tylko jawnie: ACOS_WEBHOOK_MODE=live. */
export const isWebhooksEnabled = (env: Env): boolean => env['ACOS_WEBHOOKS_ENABLED'] === '1';

export interface WebhookWiring {
  db: Queryable;
  clock: Clock;
  env: Env;
  audit: AuditSink;
  store?: WebhookStore;
  transport?: WebhookTransport;
}

/** Petla schedulera rdzenia: cyklicznie wola runDue (bez nakladania sie przebiegow). Dziala tylko przy WEBHOOKS_ENABLED. */
export class WebhookRunLoop {
  private running = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly runner: { runDue(limit?: number): Promise<unknown> },
    private readonly onError: (e: unknown) => void = (): void => undefined,
    private readonly batch = 50,
  ) {}
  async tick(): Promise<'ran' | 'overlap' | 'error'> {
    if (this.running) return 'overlap';
    this.running = true;
    try {
      await this.runner.runDue(this.batch);
      return 'ran';
    } catch (e) {
      this.onError(e);
      return 'error';
    } finally {
      this.running = false;
    }
  }
  start(intervalMs = 15_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}

export function createWebhooks(w: WebhookWiring): { service: WebhookService } | undefined {
  if (!isWebhooksEnabled(w.env)) return undefined;
  const key = w.env['ACOS_WEBHOOK_SIGNING_KEY'];
  return {
    service: new WebhookService({
      clock: w.clock,
      store: w.store ?? new PgWebhookStore(w.db),
      audit: w.audit,
      transport: w.transport ?? new FetchWebhookTransport(),
      config: {
        mode: w.env['ACOS_WEBHOOK_MODE'] === 'live' ? 'live' : 'draft',
        allowedHosts: parseAllowedHosts(w.env),
        ...(key && key.length >= 32 ? { signingKey: key } : {}),
      },
    }),
  };
}
