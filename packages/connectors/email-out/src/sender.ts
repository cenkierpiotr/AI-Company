import { assertMode, type Connector, type ConnectorMode } from '@acos/connector-sdk';
import { DEFAULT_EGRESS_WINDOW, dayKey, isEgressOpen, type EgressWindow } from './egress.js';
import { DEFAULT_EMAIL_LIMITS, warmupDailyLimit, type EmailLimits } from './limits.js';

// M4-T03: jedyna realna akcja zewnetrzna etapu M4. Domyslnie wylaczona (draft).
// Kolejnosc sprawdzen jak w dispatcherze kanalow: tryb i bramka compliance, idempotencja,
// kill-switch, cisza nocna, breaker, zgody i suppression (M4-T02), bramki kanalu (ComplianceGate),
// limity (dzienny z rozgrzewaniem, na domene, na kontakt), wysylka. Wysylka jest ostatnim krokiem.
// Do audytu ida wylacznie kody techniczne z allowlisty meta (bez adresow i kluczy idempotencji).

const DAY_MS = 86_400_000;

/** Domyslny identyfikator aktora audytu wymaga formatu UUID (walidacja PgAuditSink). */
export const EMAIL_OUT_ACTOR_ID = '00000000-0000-4000-8000-000000000000';

export type EmailOutMode = 'draft' | 'execute';

export type EmailOutReason =
  | 'sent'
  | 'execute_disabled'
  | 'compliance_gate_closed'
  | 'kill_switch_global'
  | 'kill_switch_connector'
  | 'kill_switch_agent'
  | 'night_quiet_hours'
  | 'breaker_open'
  | 'consent_denied'
  | 'suppression_unavailable'
  | 'compliance_denied'
  | 'invalid_recipient'
  | 'limit_daily'
  | 'limit_domain'
  | 'limit_contact'
  | 'transport_error'
  | 'already_queued';

export type EmailOutOutcome =
  | { status: 'sent'; messageId: string; reused: boolean }
  | { status: 'held'; messageId: string; reasonCode: EmailOutReason }
  | { status: 'failed'; messageId: string; reasonCode: EmailOutReason }
  | { status: 'blocked'; messageId: null; reasonCode: EmailOutReason };

export type OutboxStatus = 'draft' | 'approved' | 'held' | 'sent' | 'failed';

export interface OutboxRecord {
  id: string;
  contactRef: string;
  idempotencyKey: string;
  status: OutboxStatus;
  sentAt: Date | null;
}

/** Magazyn kolejki wychodzacej (tabela outbox_messages, migracja 0114). */
export interface OutboxStore {
  insert(input: { contactRef: string; idempotencyKey: string; status: OutboxStatus }): Promise<{ record: OutboxRecord; created: boolean }>;
  getByKey(idempotencyKey: string): Promise<OutboxRecord | null>;
  update(id: string, patch: { status: OutboxStatus; sentAt?: Date | null }): Promise<OutboxRecord>;
}

/** Port SMTP: dostarczenie gotowej koperty. */
export interface SmtpPort {
  deliver(msg: { from: string; to: string; subject: string; text: string; headers: Record<string, string> }): Promise<void>;
}

export interface CounterPort {
  increment(key: string, windowMs: number): Promise<number>;
  peek(key: string, windowMs: number): Promise<number>;
}

export interface BreakerPort {
  isOpen(): Promise<boolean>;
  recordFailure(): Promise<void>;
  recordSuccess(): Promise<void>;
}

export interface ConsentPort {
  check(req: {
    email: string;
    basis: 'consent' | 'legitimate_interest' | undefined;
    purpose: string;
  }): Promise<{ allowed: boolean; reason: string }>;
}

export interface ChannelCompliancePort {
  check(ctx: {
    channel: string;
    kind: 'email';
    prepared: { channel: string; recipientRef: string; payload: unknown; meta?: Record<string, unknown> };
  }): Promise<{ ok: true } | { ok: false; reasonCode: string; retryable: boolean }>;
}

export interface GatePort {
  isOpen(channel: 'email-out'): Promise<boolean>;
}

export interface HaltPort {
  isHalted(check: { agentId?: string; connectorId?: string }): Promise<{ scope: 'global' | 'agent' | 'connector' } | null>;
}

export interface AlertSink {
  raise(alert: { kind: string; reasonCode: EmailOutReason }): Promise<void>;
}

export interface AuditPort {
  append(entry: {
    actor: { kind: 'human' | 'agent' | 'system'; id: string };
    action: string;
    meta?: Record<string, unknown>;
  }): Promise<void>;
}

export interface SuppressionPort {
  has(emailHash: string): Promise<boolean>;
  add(emailHash: string, reason: string): Promise<void>;
}

export interface EmailSendRequest {
  to: string;
  from: string;
  subject: string;
  text: string;
  headers?: Record<string, string>;
  contactRef: string;
  idempotencyKey: string;
  agentId?: string;
  /** Podstawa prawna komunikacji handlowej (M4-T02); brak = odmowa. */
  basis?: 'consent' | 'legitimate_interest';
  /** Cel przetwarzania dla zgody (np. `leadgen`). */
  purpose: string;
}

export interface EmailOutDeps {
  smtp: SmtpPort;
  outbox: OutboxStore;
  counters: CounterPort;
  breaker: BreakerPort;
  consents: ConsentPort;
  compliance: ChannelCompliancePort;
  gates: GatePort;
  killSwitch: HaltPort;
  suppression: SuppressionPort;
  /** HMAC znormalizowanego adresu (klucz z SecretStore); bez niego lista wykluczen jest niesprawdzalna. */
  emailHash: (email: string) => string;
  audit: AuditPort;
  alerts: AlertSink;
  clock: { now(): Date };
  limits?: EmailLimits;
  window?: EgressWindow;
  /** Data rozpoczecia rozgrzewania skrzynki; null = najostrzejszy limit (start). */
  warmupStartedAt?: Date | null;
  actorId?: string;
}

// Klucze licznikow: doba liczona w strefie ustawien, nie w strefie procesu.
export const dailyCounterKey = (day: string): string => `email:daily:${day}`;
export const domainCounterKey = (domain: string, day: string): string => `email:domain:${domain}:${day}`;
export const contactCounterKey = (contactRef: string, day: string): string => `email:contact:${contactRef}:${day}`;

export function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at > 0 ? email.slice(at + 1).trim().toLowerCase() : '';
}

/**
 * Konektor `out` poczty wychodzacej. Tryb `execute` wymaga jawnej flagi bramki compliance:
 * bez niej konstrukcja konczy sie bledem (assertMode), wiec nie da sie "przypadkiem" wyslac.
 */
export class EmailOutConnector implements Connector {
  readonly name = 'email-out';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private readonly limits: EmailLimits;
  private readonly window: EgressWindow;
  private readonly warmupStartedAt: Date | null;
  private readonly actorId: string;

  constructor(
    private readonly d: EmailOutDeps,
    mode: EmailOutMode = 'draft',
    gates: { executeAllowed?: boolean } = {},
  ) {
    assertMode('out', mode, gates);
    this.mode = mode;
    this.limits = d.limits ?? DEFAULT_EMAIL_LIMITS;
    this.window = d.window ?? DEFAULT_EGRESS_WINDOW;
    this.warmupStartedAt = d.warmupStartedAt ?? null;
    this.actorId = d.actorId ?? EMAIL_OUT_ACTOR_ID;
  }

  /** Wysylka jednej wiadomosci; w trybie draft nic nie opuszcza systemu. */
  async send(req: EmailSendRequest): Promise<EmailOutOutcome> {
    if (this.mode !== 'execute') {
      await this.audit('email.out.blocked', { reason_code: 'execute_disabled' });
      return { status: 'blocked', messageId: null, reasonCode: 'execute_disabled' };
    }

    // Idempotencja: ten sam klucz nie dubluje wiadomosci ani wysylki.
    const existing = await this.d.outbox.getByKey(req.idempotencyKey);
    if (existing) {
      if (existing.status === 'sent') return { status: 'sent', messageId: existing.id, reused: true };
      return { status: 'held', messageId: existing.id, reasonCode: 'already_queued' };
    }

    if (!(await this.d.gates.isOpen('email-out'))) {
      await this.audit('email.out.blocked', { reason_code: 'compliance_gate_closed' });
      return { status: 'blocked', messageId: null, reasonCode: 'compliance_gate_closed' };
    }

    const halted = await this.d.killSwitch.isHalted({
      ...(req.agentId ? { agentId: req.agentId } : {}),
      connectorId: this.name,
    });
    if (halted) {
      const reasonCode = `kill_switch_${halted.scope}` as EmailOutReason;
      await this.audit('email.out.held', { reason_code: reasonCode, scope: halted.scope });
      return { status: 'held', messageId: await this.remember(req, 'held'), reasonCode };
    }

    const now = this.d.clock.now();

    // Cisza nocna: wiadomosc zostaje w kolejce jako approved i czeka do konca okna (od 07:00).
    if (!isEgressOpen(now, this.window)) {
      await this.audit('email.out.held', { reason_code: 'night_quiet_hours' });
      return { status: 'held', messageId: await this.remember(req, 'approved'), reasonCode: 'night_quiet_hours' };
    }

    if (await this.d.breaker.isOpen()) {
      await this.audit('email.out.held', { reason_code: 'breaker_open' });
      return { status: 'held', messageId: await this.remember(req, 'held'), reasonCode: 'breaker_open' };
    }

    const domain = domainOf(req.to);
    if (!domain) {
      await this.audit('email.out.blocked', { reason_code: 'invalid_recipient' });
      return { status: 'blocked', messageId: null, reasonCode: 'invalid_recipient' };
    }

    // Lista wykluczen sprawdzana osobno (fail closed), potem zgody i bramki kanalu.
    let suppressed: boolean;
    try {
      suppressed = await this.d.suppression.has(this.d.emailHash(req.to));
    } catch {
      await this.audit('email.out.blocked', { reason_code: 'suppression_unavailable' });
      return { status: 'blocked', messageId: null, reasonCode: 'suppression_unavailable' };
    }
    if (suppressed) {
      await this.audit('email.out.blocked', { reason_code: 'consent_denied' });
      return { status: 'blocked', messageId: null, reasonCode: 'consent_denied' };
    }

    const consent = await this.d.consents.check({ email: req.to, basis: req.basis, purpose: req.purpose });
    if (!consent.allowed) {
      const reasonCode: EmailOutReason =
        consent.reason === 'suppression_unavailable' ? 'suppression_unavailable' : 'consent_denied';
      await this.audit('email.out.blocked', { reason_code: reasonCode });
      return { status: 'blocked', messageId: null, reasonCode };
    }

    const gate = await this.d.compliance.check({
      channel: this.name,
      kind: 'email',
      prepared: {
        channel: this.name,
        recipientRef: req.contactRef,
        payload: null,
        meta: { aiLabeled: true, recipientDomain: domain },
      },
    });
    if (!gate.ok) {
      const reasonCode: EmailOutReason = 'compliance_denied';
      if (gate.retryable) {
        // Odroczenie (np. godziny kontaktu odbiorcy): wiadomosc zostaje w kolejce, nie ginie.
        await this.audit('email.out.held', { reason_code: reasonCode });
        return { status: 'held', messageId: await this.remember(req, 'approved'), reasonCode };
      }
      await this.audit('email.out.blocked', { reason_code: reasonCode });
      return { status: 'blocked', messageId: null, reasonCode };
    }

    const day = dayKey(now, this.window.tz);
    const dailyLimit = warmupDailyLimit(this.limits, this.warmupStartedAt, now);
    if ((await this.d.counters.peek(dailyCounterKey(day), DAY_MS)) >= dailyLimit) return this.limit(req, 'limit_daily');
    if ((await this.d.counters.peek(domainCounterKey(domain, day), DAY_MS)) >= this.limits.perDomain) return this.limit(req, 'limit_domain');
    if ((await this.d.counters.peek(contactCounterKey(req.contactRef, day), DAY_MS)) >= this.limits.perContact) return this.limit(req, 'limit_contact');

    const { record } = await this.d.outbox.insert({
      contactRef: req.contactRef,
      idempotencyKey: req.idempotencyKey,
      status: 'approved',
    });

    try {
      await this.d.smtp.deliver({ from: req.from, to: req.to, subject: req.subject, text: req.text, headers: req.headers ?? {} });
    } catch {
      await this.d.breaker.recordFailure();
      await this.d.outbox.update(record.id, { status: 'failed' });
      await this.audit('email.out.failed', { reason_code: 'transport_error', message_id: record.id });
      return { status: 'failed', messageId: record.id, reasonCode: 'transport_error' };
    }

    // Limity zajmowane dopiero po udanej wysylce: nieudana proba nie zjada budzetu dnia.
    await this.d.breaker.recordSuccess();
    await this.d.counters.increment(dailyCounterKey(day), DAY_MS);
    await this.d.counters.increment(domainCounterKey(domain, day), DAY_MS);
    await this.d.counters.increment(contactCounterKey(req.contactRef, day), DAY_MS);
    await this.d.outbox.update(record.id, { status: 'sent', sentAt: now });
    await this.audit('email.out.sent', { reason_code: 'sent', message_id: record.id });
    return { status: 'sent', messageId: record.id, reused: false };
  }

  /** Twarde odbicie: adres trafia na liste wykluczen jako HMAC i nie dostanie kolejnej wiadomosci. */
  async recordHardBounce(email: string, reason = 'bounce'): Promise<void> {
    await this.d.suppression.add(this.d.emailHash(email), reason);
    await this.audit('email.out.bounced', { reason_code: reason });
  }

  private async limit(req: EmailSendRequest, reasonCode: EmailOutReason): Promise<EmailOutOutcome> {
    const messageId = await this.remember(req, 'held');
    await this.d.alerts.raise({ kind: 'email_limit_exceeded', reasonCode });
    await this.audit('email.out.held', { reason_code: reasonCode, message_id: messageId });
    return { status: 'held', messageId, reasonCode };
  }

  private async remember(req: EmailSendRequest, status: OutboxStatus): Promise<string> {
    const { record } = await this.d.outbox.insert({
      contactRef: req.contactRef,
      idempotencyKey: req.idempotencyKey,
      status,
    });
    return record.id;
  }

  private async audit(action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor: { kind: 'system', id: this.actorId }, action, meta });
  }
}

// ---- implementacje w pamieci (testy jednostkowe, bez Dockera) ----

export class InMemoryOutboxStore implements OutboxStore {
  private seq = 0;
  readonly rows = new Map<string, OutboxRecord>();
  private readonly byKey = new Map<string, string>();

  async insert(input: {
    contactRef: string;
    idempotencyKey: string;
    status: OutboxStatus;
  }): Promise<{ record: OutboxRecord; created: boolean }> {
    const existingId = this.byKey.get(input.idempotencyKey);
    if (existingId !== undefined) {
      const row = this.rows.get(existingId);
      if (row) return { record: { ...row }, created: false };
    }
    const id = `msg-${++this.seq}`;
    const record: OutboxRecord = {
      id,
      contactRef: input.contactRef,
      idempotencyKey: input.idempotencyKey,
      status: input.status,
      sentAt: null,
    };
    this.rows.set(id, record);
    this.byKey.set(input.idempotencyKey, id);
    return { record: { ...record }, created: true };
  }

  async getByKey(idempotencyKey: string): Promise<OutboxRecord | null> {
    const id = this.byKey.get(idempotencyKey);
    const row = id === undefined ? undefined : this.rows.get(id);
    return row ? { ...row } : null;
  }

  async update(id: string, patch: { status: OutboxStatus; sentAt?: Date | null }): Promise<OutboxRecord> {
    const row = this.rows.get(id);
    if (!row) throw new Error(`brak wiadomosci ${id}`);
    const next: OutboxRecord = {
      ...row,
      status: patch.status,
      sentAt: patch.sentAt === undefined ? row.sentAt : patch.sentAt,
    };
    this.rows.set(id, next);
    return { ...next };
  }
}

export class RecordingSmtp implements SmtpPort {
  readonly sent: Array<{ from: string; to: string; subject: string; text: string; headers: Record<string, string> }> = [];
  constructor(private readonly failWith: Error | null = null) {}
  async deliver(msg: {
    from: string;
    to: string;
    subject: string;
    text: string;
    headers: Record<string, string>;
  }): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(msg);
  }
}

export class InMemoryAlertSink implements AlertSink {
  readonly raised: Array<{ kind: string; reasonCode: EmailOutReason }> = [];
  async raise(alert: { kind: string; reasonCode: EmailOutReason }): Promise<void> {
    this.raised.push(alert);
  }
}

export class InMemoryAuditLog implements AuditPort {
  readonly entries: Array<{
    actor: { kind: 'human' | 'agent' | 'system'; id: string };
    action: string;
    meta?: Record<string, unknown>;
  }> = [];
  async append(entry: {
    actor: { kind: 'human' | 'agent' | 'system'; id: string };
    action: string;
    meta?: Record<string, unknown>;
  }): Promise<void> {
    this.entries.push(entry);
  }
}

export class InMemorySuppression implements SuppressionPort {
  readonly hashes = new Set<string>();
  readonly reasons = new Map<string, string>();
  constructor(private readonly failOnHas = false) {}
  async has(emailHash: string): Promise<boolean> {
    if (this.failOnHas) throw new Error('suppression: magazyn niedostepny');
    return this.hashes.has(emailHash);
  }
  async add(emailHash: string, reason: string): Promise<void> {
    this.hashes.add(emailHash);
    this.reasons.set(emailHash, reason);
  }
}
