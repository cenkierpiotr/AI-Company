import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import { labelAiContent } from '../compliance/ai-content-label.js';
import { DomainError, requireHuman, type Actor } from '../w53-common/errors.js';
import { checkWebhookUrl } from './allowlist.js';
import { deriveSecret, signPayload } from './signing.js';
import type { WebhookStore } from './store.js';
import type { WebhookTransport } from './transport.js';
import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  eventMatches,
  isValidEventName,
  isValidEventPattern,
  type Delivery,
  type Subscription,
  type WebhookMode,
} from './types.js';

export interface WebhookConfig {
  /** draft (domyslnie): dostawy zapisane, nic nie wychodzi. live: wysylka dla aktywnych subskrypcji. */
  mode: WebhookMode;
  /** Pusta lista = nic nie wychodzi. */
  allowedHosts: readonly string[];
  /** Klucz glowny sekretow subskrypcji; brak = nie da sie podpisac, wiec nic nie wychodzi. */
  signingKey?: string;
}

export interface WebhookServiceDeps {
  clock: Clock;
  store: WebhookStore;
  audit: AuditSink;
  transport: WebhookTransport;
  config: WebhookConfig;
  newId?: () => string;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Leasing claimu (ms): po padzie workera w trakcie wysylki dostawa wraca do kolejki po tym czasie. */
  leaseMs?: number;
}

export interface RunResult {
  delivered: number;
  retried: number;
  dead: number;
  skipped: 'draft_mode' | 'no_signing_key' | null;
}

const MAX_BODY = 262_144;

/**
 * Webhooki wychodzace: rejestr subskrypcji, dostawy (outbox) z podpisem HMAC, retry z backoffem i DLQ.
 * Fail closed: pusta allowlista, tryb draft lub brak klucza = brak wysylki. Aktywacja, zwolnienie z draftu i
 * ponowienie z DLQ wylacznie przez czlowieka; audyt kazdej zmiany (bez tresci ladunku i bez sekretow).
 */
export class WebhookService {
  private readonly id: () => string;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly leaseMs: number;
  constructor(private readonly d: WebhookServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.maxAttempts = d.maxAttempts ?? 6;
    this.baseDelayMs = d.baseDelayMs ?? 30_000;
    this.maxDelayMs = d.maxDelayMs ?? 3_600_000;
    this.leaseMs = d.leaseMs ?? 300_000;
  }

  status(): { mode: WebhookMode; allowedHostsCount: number; signingKeyConfigured: boolean } {
    const c = this.d.config;
    return { mode: c.mode, allowedHostsCount: c.allowedHosts.length, signingKeyConfigured: Boolean(c.signingKey) };
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action: `webhook.${action}`, meta });
  }

  /** Rejestracja zawsze jako pending; sekret zwracany jedyny raz (nie jest przechowywany). */
  async subscribe(input: { event: string; url: string }, actor: Actor): Promise<{ subscription: Subscription; secret: string | null; created: boolean }> {
    requireHuman(actor, 'Rejestracja webhooka');
    const event = input.event.trim();
    if (!isValidEventPattern(event)) throw new DomainError('INVALID', 'Zdarzenie: np. invoice.created, invoice.* lub *.');
    const chk = checkWebhookUrl(input.url.trim(), this.d.config.allowedHosts);
    if (!chk.ok) {
      await this.audit(actor, 'subscription.rejected', { event, reason_code: chk.reason });
      throw new DomainError('INVALID', `Adres webhooka odrzucony: ${chk.reason}.`);
    }
    if (!this.d.config.signingKey) throw new DomainError('INVALID', 'Brak ACOS_WEBHOOK_SIGNING_KEY: nie mozna podpisywac dostaw.');
    const sub: Subscription = {
      id: this.id(),
      event,
      url: chk.url.toString(),
      status: 'pending',
      createdBy: actor.id,
      approvedBy: null,
      createdAt: this.nowIso(),
      approvedAt: null,
    };
    const res = await this.d.store.insertSubscription(sub);
    if (!res.created) return { subscription: res.item, secret: null, created: false };
    await this.audit(actor, 'subscription.created', { id: sub.id, event });
    return { subscription: sub, secret: deriveSecret(this.d.config.signingKey, sub.id), created: true };
  }

  /** Aktywuje czlowiek inny niz autor. */
  async activate(id: string, actor: Actor): Promise<Subscription> {
    requireHuman(actor, 'Aktywacja webhooka');
    const cur = await this.d.store.getSubscription(id);
    if (!cur) throw new DomainError('NOT_FOUND', 'Subskrypcja: nie znaleziono.');
    if (cur.createdBy === actor.id) throw new DomainError('FORBIDDEN', 'Aktywacja: wymagana decyzja innego czlowieka niz autor.');
    const next = await this.d.store.transitionSubscription(id, ['pending'], { status: 'active', approvedBy: actor.id, approvedAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', 'Subskrypcja nie jest w statusie pending.');
    await this.audit(actor, 'subscription.activated', { id });
    return next;
  }

  async disable(id: string, actor: Actor): Promise<Subscription> {
    requireHuman(actor, 'Wylaczenie webhooka');
    const next = await this.d.store.transitionSubscription(id, ['pending', 'active'], { status: 'disabled' });
    if (!next) throw new DomainError('NOT_FOUND', 'Subskrypcja: nie znaleziono lub juz wylaczona.');
    await this.audit(actor, 'subscription.disabled', { id });
    return next;
  }

  /** Zdarzenie wewnetrzne -> dostawy dla aktywnych, pasujacych subskrypcji (draft w trybie draft). Idempotentne po eventId. */
  async emit(event: string, eventId: string, data: unknown, actor: Actor = { kind: 'system', id: 'webhooks' }, opts: { aiGenerated?: boolean } = {}): Promise<{ created: number; mode: WebhookMode }> {
    if (!isValidEventName(event)) throw new DomainError('INVALID', 'Nazwa zdarzenia niepoprawna.');
    if (eventId.length < 1 || eventId.length > 200) throw new DomainError('INVALID', 'eventId: 1-200 znakow.');
    const now = this.nowIso();
    // Art. 50 AI Act: zdarzenie z trescia AI niesie znacznik ai_generated w kopercie (obok data).
    const envelope = { id: eventId, event, created_at: now, data };
    const body = JSON.stringify(opts.aiGenerated === true ? labelAiContent(envelope) : envelope);
    if (body.length > MAX_BODY) throw new DomainError('INVALID', 'Ladunek zdarzenia za duzy.');
    const mode = this.d.config.mode;
    let created = 0;
    for (const s of await this.d.store.listSubscriptions('active')) {
      if (!eventMatches(s.event, event)) continue;
      const del: Delivery = {
        id: this.id(),
        subscriptionId: s.id,
        event,
        eventId,
        body,
        status: mode === 'live' ? 'queued' : 'draft',
        attempts: 0,
        nextAttemptAt: now,
        lastError: null,
        createdAt: now,
        deliveredAt: null,
        deadAt: null,
      };
      const r = await this.d.store.insertDelivery(del);
      if (!r.created) continue;
      created++;
      await this.audit(actor, mode === 'live' ? 'delivery.queued' : 'delivery.drafted', { id: del.id, subscription_id: s.id, event });
    }
    return { created, mode };
  }

  /** Zwolnienie dostawy z draftu do kolejki: czlowiek, tryb live i aktywna subskrypcja. */
  async release(deliveryId: string, actor: Actor): Promise<Delivery> {
    requireHuman(actor, 'Zwolnienie dostawy');
    if (this.d.config.mode !== 'live') throw new DomainError('CONFLICT', 'Tryb draft: zwolnienie niemozliwe (ACOS_WEBHOOK_MODE != live).');
    const cur = await this.d.store.getDelivery(deliveryId);
    if (!cur) throw new DomainError('NOT_FOUND', 'Dostawa: nie znaleziono.');
    const sub = await this.d.store.getSubscription(cur.subscriptionId);
    if (!sub || sub.status !== 'active') throw new DomainError('CONFLICT', 'Subskrypcja nieaktywna.');
    const next = await this.d.store.transitionDelivery(deliveryId, ['draft'], { status: 'queued', nextAttemptAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', 'Dostawa nie jest szkicem.');
    await this.audit(actor, 'delivery.released', { id: deliveryId });
    return next;
  }

  /** Ponowienie z DLQ (zeruje licznik prob). */
  async requeueDead(deliveryId: string, actor: Actor): Promise<Delivery> {
    requireHuman(actor, 'Ponowienie dostawy');
    const next = await this.d.store.transitionDelivery(deliveryId, ['dead'], { status: 'queued', attempts: 0, nextAttemptAt: this.nowIso(), lastError: null, deadAt: null });
    if (!next) throw new DomainError('NOT_FOUND', 'Dostawa nie istnieje albo nie jest w DLQ.');
    await this.audit(actor, 'delivery.requeued', { id: deliveryId });
    return next;
  }

  private backoffMs(attempts: number): number {
    return Math.min(this.baseDelayMs * 2 ** (attempts - 1), this.maxDelayMs);
  }

  /** Przetwarza wymagalne dostawy. W trybie draft lub bez klucza nic nie wysyla. */
  async runDue(limit = 50): Promise<RunResult> {
    const out: RunResult = { delivered: 0, retried: 0, dead: 0, skipped: null };
    const c = this.d.config;
    if (c.mode !== 'live') return { ...out, skipped: 'draft_mode' };
    if (!c.signingKey) return { ...out, skipped: 'no_signing_key' };
    const sys: Actor = { kind: 'system', id: 'webhooks' };
    const due = await this.d.store.claimDue(this.nowIso(), new Date(this.d.clock.nowMs() + this.leaseMs).toISOString(), limit);
    for (const del of due) {
      const sub = await this.d.store.getSubscription(del.subscriptionId);
      if (!sub || sub.status !== 'active') {
        if (await this.kill(del, 0, 'SUBSCRIPTION_INACTIVE', sys)) out.dead++;
        continue;
      }
      // Allowlista sprawdzana przy KAZDEJ wysylce (zmiana ENV obowiazuje od razu).
      const chk = checkWebhookUrl(sub.url, c.allowedHosts);
      if (!chk.ok) {
        if (await this.kill(del, 0, chk.reason, sys)) out.dead++;
        continue;
      }
      const ts = Math.floor(this.d.clock.nowMs() / 1000);
      const secret = deriveSecret(c.signingKey, sub.id);
      const headers = {
        'content-type': 'application/json',
        [TIMESTAMP_HEADER]: String(ts),
        [SIGNATURE_HEADER]: signPayload(secret, ts, del.body),
        [EVENT_HEADER]: del.event,
        [DELIVERY_HEADER]: del.id,
      };
      let status = 0;
      let errName = 'NETWORK_ERROR';
      try {
        status = (await this.d.transport.post(chk.url.toString(), headers, del.body)).status;
        errName = `HTTP_${status}`;
      } catch {
        status = 0;
      }
      const attempts = del.attempts + 1;
      if (status >= 200 && status < 300) {
        const ok = await this.d.store.transitionDelivery(del.id, ['queued'], { status: 'delivered', attempts, deliveredAt: this.nowIso(), lastError: null });
        if (ok) {
          out.delivered++;
          await this.audit(sys, 'delivery.sent', { id: del.id, subscription_id: sub.id, attempts, http_status: status });
        }
        continue;
      }
      const permanent = status >= 400 && status < 500 && status !== 408 && status !== 429;
      if (permanent || attempts >= this.maxAttempts) {
        if (await this.kill(del, attempts, errName, sys)) out.dead++;
        continue;
      }
      const nextAt = new Date(this.d.clock.nowMs() + this.backoffMs(attempts)).toISOString();
      await this.d.store.transitionDelivery(del.id, ['queued'], { attempts, nextAttemptAt: nextAt, lastError: errName });
      out.retried++;
      await this.audit(sys, 'delivery.retry', { id: del.id, attempts, reason_code: errName, next_attempt_at: nextAt });
    }
    return out;
  }

  /** Do DLQ. */
  private async kill(del: Delivery, attempts: number, reason: string, actor: Actor): Promise<boolean> {
    const dead = await this.d.store.transitionDelivery(del.id, ['queued'], { status: 'dead', attempts: attempts || del.attempts, deadAt: this.nowIso(), lastError: reason });
    if (!dead) return false;
    await this.audit(actor, 'delivery.dead', { id: del.id, subscription_id: del.subscriptionId, attempts: dead.attempts, reason_code: reason });
    return true;
  }

  listSubscriptions(): Promise<Subscription[]> {
    return this.d.store.listSubscriptions();
  }
  listDeliveries(status?: Delivery['status']): Promise<Delivery[]> {
    return this.d.store.listDeliveries(status);
  }
}
