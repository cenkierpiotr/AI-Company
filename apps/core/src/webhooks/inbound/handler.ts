// Rdzeń obsługi webhooka przychodzącego (K2): limit rozmiaru, weryfikacja podpisu na surowym ciele,
// dedup po event_id, zapis do outboxa, dopiero potem 2xx. Treść zawsze untrusted.
import type { SignatureVerifier, VerifiedEvent, WebhookHeaders } from './verifiers/types.js';
import type { DedupStore } from './dedup.js';
import { DEFAULT_DEDUP_TTL_MS } from './dedup.js';

export const DEFAULT_MAX_BODY_BYTES = 256 * 1024;

export type EnqueueOutbox = (subject: string, envelope: Record<string, unknown>) => Promise<void>;

export interface InboundRoute {
  route: string;
  verifier: SignatureVerifier;
  /** Temat outboxa, np. `evt.payment.webhook`. */
  subject: string;
  /** Opcjonalny handler po zapisie (tylko lekkie, np. metryki); logika biznesowa idzie przez outbox. */
  handler?: (evt: VerifiedEvent) => Promise<void>;
  maxBodyBytes?: number;
  dedupTtlMs?: number;
  /** Dostawca wymaga odpowiedzi tekstowej (np. SMSAPI: `OK`) zamiast JSON przy 2xx. */
  okText?: string;
  /** Dostawca wola callback GET (np. SMSAPI DLR): query string jest traktowany jak surowe cialo. */
  acceptGet?: boolean;
}

export type InboundOutcome =
  | { status: 200; body: { ok: true; duplicate: boolean } }
  | { status: 400 | 401 | 413 | 500 | 503; body: { ok: false; code: string } };

export interface InboundDeps {
  dedup: DedupStore;
  enqueue: EnqueueOutbox;
  now: () => Date;
}

export class InboundWebhookRegistry {
  private readonly routes = new Map<string, InboundRoute>();
  register(r: InboundRoute): void {
    if (!/^[a-z0-9][a-z0-9\-_/]*$/.test(r.route)) throw new Error(`Niepoprawna nazwa trasy: ${r.route}`);
    if (this.routes.has(r.route)) throw new Error(`Trasa już zarejestrowana: ${r.route}`);
    this.routes.set(r.route, r);
  }
  get(route: string): InboundRoute | undefined {
    return this.routes.get(route);
  }
  list(): string[] {
    return [...this.routes.keys()];
  }
}

/** Skrót zgodny z planem: registerInboundWebhook(route, verifier, handler). */
export function registerInboundWebhook(
  registry: InboundWebhookRegistry,
  route: string,
  verifier: SignatureVerifier,
  handler: (evt: VerifiedEvent) => Promise<void>,
  subject = `evt.webhook.${route.replace(/[^a-z0-9]+/g, '.')}`,
): void {
  registry.register({ route, verifier, handler, subject });
}

export async function processInbound(
  deps: InboundDeps,
  cfg: InboundRoute | undefined,
  headers: WebhookHeaders,
  rawBody: Buffer,
): Promise<InboundOutcome> {
  if (!cfg) return { status: 400, body: { ok: false, code: 'UNKNOWN_ROUTE' } };
  if (rawBody.length > (cfg.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES)) return { status: 413, body: { ok: false, code: 'BODY_TOO_LARGE' } };
  const now = deps.now();
  const v = cfg.verifier.verify(headers, rawBody, now);
  if (!v.ok) return { status: 401, body: { ok: false, code: v.reason.toUpperCase() } };

  const ttl = cfg.dedupTtlMs ?? DEFAULT_DEDUP_TTL_MS;
  if (!(await deps.dedup.claim(cfg.route, v.eventId, now, ttl))) return { status: 200, body: { ok: true, duplicate: true } };

  const evt: VerifiedEvent = { route: cfg.route, eventId: v.eventId, eventType: v.eventType, receivedAt: now, rawBody, untrusted: true };
  try {
    await deps.enqueue(cfg.subject, {
      route: cfg.route,
      eventId: v.eventId,
      eventType: v.eventType ?? null,
      receivedAt: now.toISOString(),
      bodyBase64: rawBody.toString('base64'),
      taint: 'untrusted',
    });
  } catch {
    await deps.dedup.release(cfg.route, v.eventId).catch(() => undefined);
    return { status: 503, body: { ok: false, code: 'OUTBOX_UNAVAILABLE' } };
  }
  if (cfg.handler) {
    try {
      await cfg.handler(evt);
    } catch {
      // Zdarzenie jest już w outboxie (at-least-once); błąd handlera nie cofa potwierdzenia.
    }
  }
  return { status: 200, body: { ok: true, duplicate: false } };
}
