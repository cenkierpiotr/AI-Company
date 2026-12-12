import { randomUUID } from 'node:crypto';
import type { Clock, Queryable } from '../safety/counter-store.js';
import type { ChannelKind, PreparedMessage } from './adapter.js';

// OIC-T09: bramki zgodnosci kanalow. Wszystkie decyzje to kody techniczne; tresci wiadomosci nie czytamy.
// Kody "odroczone" (retryable) zostawiaja wysylke jako draft, zeby nic nie ginelo z kolejki;
// kody trwale koncza sie statusem blocked.
export type ComplianceReason =
  | 'ai_sender_label_missing'
  | 'recipient_opted_out'
  | 'consent_missing'
  | 'bec_domain_missing'
  | 'bec_domain_unverified'
  | 'bec_payment_change_unconfirmed'
  | 'recipient_tz_missing'
  | 'recipient_tz_invalid'
  | 'outside_contact_hours'
  | 'rate_limited_recipient'
  | 'rate_limited_channel';

export interface GateDenial {
  ok: false;
  reasonCode: ComplianceReason;
  retryable: boolean;
}
export type GateDecision = { ok: true } | GateDenial;

export interface ChannelPolicy {
  consentRequired: boolean;
  // Minuty doby lokalnej odbiorcy [start, end); brak = bez ograniczen godzinowych.
  window: { startMin: number; endMin: number } | null;
  rateWindowSeconds: number;
  perRecipientMax: number;
  perChannelMax: number;
}

// Domyslne polityki wg rodzaju kanalu, gdy brak wiersza w channel_policies (SMS i telefon: zgoda + okno 8-20).
export function defaultPolicy(kind: ChannelKind): ChannelPolicy {
  const intrusive = kind === 'sms' || kind === 'voice';
  return {
    consentRequired: intrusive,
    window: intrusive ? { startMin: 8 * 60, endMin: 20 * 60 } : null,
    rateWindowSeconds: 3600,
    perRecipientMax: 5,
    perChannelMax: 200,
  };
}

export interface PolicyStore {
  get(channel: string): Promise<ChannelPolicy | null>;
}
export interface OptOutStore {
  isOptedOut(channel: string, recipientRef: string): Promise<boolean>;
}
export interface ConsentStore {
  hasConsent(channel: string, recipientRef: string): Promise<boolean>;
}
export interface BecEvidence {
  isDomainVerified(recipientRef: string, domain: string): Promise<boolean>;
  // Potwierdzenie zmiany danych platniczych (rekord wystawiony przez czlowieka dla tego odbiorcy).
  isPaymentChangeConfirmed(confirmationId: string, recipientRef: string): Promise<boolean>;
}

export interface ReserveArgs {
  channel: string;
  recipientRef: string;
  now: Date;
  windowSeconds: number;
  perRecipientMax: number;
  perChannelMax: number;
}
export type ReserveResult =
  | { ok: true; token: string }
  | { ok: false; reasonCode: 'rate_limited_recipient' | 'rate_limited_channel' };

export interface RateStore {
  // Rezerwuje slot, jesli limity (okno ruchome) nie sa przekroczone.
  reserve(args: ReserveArgs): Promise<ReserveResult>;
  release(token: string): Promise<void>;
}

export interface ComplianceDeps {
  policies: PolicyStore;
  optouts: OptOutStore;
  consents: ConsentStore;
  bec: BecEvidence;
  rates: RateStore;
  // Jedyne zrodlo czasu (zasada Clock, bez new Date()).
  clock: Pick<Clock, 'now'>;
}

export interface GateContext {
  channel: string;
  kind: ChannelKind;
  prepared: PreparedMessage;
}

const deny = (reasonCode: ComplianceReason, retryable = false): GateDenial => ({ ok: false, reasonCode, retryable });

// Minuta doby w strefie IANA; RangeError dla nieznanej strefy obsluguje wywolujacy.
function minuteOfDay(now: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  return h * 60 + m;
}

export class ComplianceGate {
  constructor(private readonly d: ComplianceDeps) {}

  // Sprawdzenia od trwalych do odroczonych (godziny kontaktu na koncu).
  async check(ctx: GateContext): Promise<GateDecision> {
    const { channel, kind, prepared } = ctx;
    const meta = prepared.meta ?? {};
    const ref = prepared.recipientRef;

    if (meta.aiLabeled !== true) return deny('ai_sender_label_missing');

    if ((await this.d.optouts.isOptedOut(channel, ref)) || (await this.d.optouts.isOptedOut('*', ref))) {
      return deny('recipient_opted_out');
    }
    const policy = (await this.d.policies.get(channel)) ?? defaultPolicy(kind);
    if (policy.consentRequired && !(await this.d.consents.hasConsent(channel, ref))) return deny('consent_missing');

    // Anty-BEC: e-mail tylko do zweryfikowanej domeny odbiorcy, zmiana danych platniczych tylko z potwierdzeniem.
    if (kind === 'email') {
      const domain = typeof meta.recipientDomain === 'string' ? meta.recipientDomain.toLowerCase() : '';
      if (!domain) return deny('bec_domain_missing');
      if (!(await this.d.bec.isDomainVerified(ref, domain))) return deny('bec_domain_unverified');
    }
    // Fail-closed: tylko jawne false oznacza brak zmiany danych platniczych (np. "true" jako string tez wymaga potwierdzenia).
    if (meta.paymentDetailsChange !== undefined && meta.paymentDetailsChange !== false) {
      const id = meta.paymentChangeConfirmationId;
      if (typeof id !== 'string' || !id || !(await this.d.bec.isPaymentChangeConfirmed(id, ref))) return deny('bec_payment_change_unconfirmed');
    }

    if (policy.window) {
      if (!meta.recipientTz) return deny('recipient_tz_missing');
      let min: number;
      try {
        min = minuteOfDay(this.d.clock.now(), meta.recipientTz);
      } catch {
        return deny('recipient_tz_invalid');
      }
      if (min < policy.window.startMin || min >= policy.window.endMin) return deny('outside_contact_hours', true);
    }
    return { ok: true };
  }

  // Rezerwacja limitu tuz przed wysylka (po kill-switchu); nadmiar jest odraczany, nie gubiony.
  async reserve(ctx: GateContext): Promise<{ ok: true; token: string } | GateDenial> {
    const policy = (await this.d.policies.get(ctx.channel)) ?? defaultPolicy(ctx.kind);
    const r = await this.d.rates.reserve({
      channel: ctx.channel,
      recipientRef: ctx.prepared.recipientRef,
      now: this.d.clock.now(),
      windowSeconds: policy.rateWindowSeconds,
      perRecipientMax: policy.perRecipientMax,
      perChannelMax: policy.perChannelMax,
    });
    return r.ok ? r : deny(r.reasonCode, true);
  }

  release(token: string): Promise<void> {
    return this.d.rates.release(token);
  }
}

// ---- implementacja w pamieci (testy, dev) ----

export class InMemoryCompliance implements PolicyStore, OptOutStore, ConsentStore, BecEvidence, RateStore {
  readonly policies = new Map<string, ChannelPolicy>();
  readonly optouts = new Set<string>();
  readonly consents = new Set<string>();
  readonly domains = new Set<string>();
  readonly confirmations = new Set<string>();
  private readonly log = new Map<string, { channel: string; recipientRef: string; at: number }>();

  async get(channel: string): Promise<ChannelPolicy | null> {
    return this.policies.get(channel) ?? null;
  }
  async isOptedOut(channel: string, recipientRef: string): Promise<boolean> {
    return this.optouts.has(`${channel}|${recipientRef}`);
  }
  async hasConsent(channel: string, recipientRef: string): Promise<boolean> {
    return this.consents.has(`${channel}|${recipientRef}`);
  }
  async isDomainVerified(recipientRef: string, domain: string): Promise<boolean> {
    return this.domains.has(`${recipientRef}|${domain}`);
  }
  async isPaymentChangeConfirmed(confirmationId: string, recipientRef: string): Promise<boolean> {
    return this.confirmations.has(`${confirmationId}|${recipientRef}`);
  }
  async reserve(a: ReserveArgs): Promise<ReserveResult> {
    const since = a.now.getTime() - a.windowSeconds * 1000;
    let perChannel = 0;
    let perRecipient = 0;
    for (const r of this.log.values()) {
      if (r.channel !== a.channel || r.at <= since) continue;
      perChannel++;
      if (r.recipientRef === a.recipientRef) perRecipient++;
    }
    if (perRecipient >= a.perRecipientMax) return { ok: false, reasonCode: 'rate_limited_recipient' };
    if (perChannel >= a.perChannelMax) return { ok: false, reasonCode: 'rate_limited_channel' };
    const token = randomUUID();
    this.log.set(token, { channel: a.channel, recipientRef: a.recipientRef, at: a.now.getTime() });
    return { ok: true, token };
  }
  async release(token: string): Promise<void> {
    this.log.delete(token);
  }
}

// ---- implementacja Postgres ----

export class PgCompliance implements PolicyStore, OptOutStore, ConsentStore, BecEvidence, RateStore {
  constructor(private readonly db: Queryable) {}

  async get(channel: string): Promise<ChannelPolicy | null> {
    const res = await this.db.query(
      `SELECT consent_required, window_start_min, window_end_min, rate_window_seconds, per_recipient_max, per_channel_max
         FROM channel_policies WHERE channel = $1`,
      [channel],
    );
    const r = res.rows[0];
    if (!r) return null;
    const start = r['window_start_min'] as number | null;
    const end = r['window_end_min'] as number | null;
    return {
      consentRequired: Boolean(r['consent_required']),
      window: start === null || end === null ? null : { startMin: Number(start), endMin: Number(end) },
      rateWindowSeconds: Number(r['rate_window_seconds']),
      perRecipientMax: Number(r['per_recipient_max']),
      perChannelMax: Number(r['per_channel_max']),
    };
  }

  async isOptedOut(channel: string, recipientRef: string): Promise<boolean> {
    const res = await this.db.query(`SELECT 1 FROM channel_optouts WHERE channel = $1 AND recipient_ref = $2`, [channel, recipientRef]);
    return res.rows.length > 0;
  }

  async hasConsent(channel: string, recipientRef: string): Promise<boolean> {
    const res = await this.db.query(
      `SELECT 1 FROM channel_consents WHERE channel = $1 AND recipient_ref = $2 AND revoked_at IS NULL`,
      [channel, recipientRef],
    );
    return res.rows.length > 0;
  }

  async isDomainVerified(recipientRef: string, domain: string): Promise<boolean> {
    const res = await this.db.query(
      `SELECT 1 FROM channel_verified_domains WHERE recipient_ref = $1 AND domain = $2`,
      [recipientRef, domain],
    );
    return res.rows.length > 0;
  }

  async isPaymentChangeConfirmed(confirmationId: string, recipientRef: string): Promise<boolean> {
    const res = await this.db.query(
      `SELECT 1 FROM channel_payment_confirmations WHERE id = $1 AND recipient_ref = $2`,
      [confirmationId, recipientRef],
    );
    return res.rows.length > 0;
  }

  // Jedno zapytanie: wstawia slot tylko gdy oba limity maja jeszcze miejsce (okno ruchome).
  async reserve(a: ReserveArgs): Promise<ReserveResult> {
    const res = await this.db.query(
      `WITH win AS (
         SELECT count(*) FILTER (WHERE recipient_ref = $2) AS rcp, count(*) AS ch
           FROM channel_send_log
          WHERE channel = $1 AND released_at IS NULL AND sent_at > $3::timestamptz - make_interval(secs => $4)
       ), ins AS (
         INSERT INTO channel_send_log (channel, recipient_ref, sent_at)
         SELECT $1, $2, $3 FROM win WHERE rcp < $5 AND ch < $6 RETURNING id
       )
       SELECT (SELECT id FROM ins) AS id, (SELECT rcp >= $5 FROM win) AS rcp_full`,
      [a.channel, a.recipientRef, a.now.toISOString(), a.windowSeconds, a.perRecipientMax, a.perChannelMax],
    );
    const row = res.rows[0];
    const id = row?.['id'];
    if (id !== null && id !== undefined) return { ok: true, token: String(id) };
    return { ok: false, reasonCode: row?.['rcp_full'] ? 'rate_limited_recipient' : 'rate_limited_channel' };
  }

  async release(token: string): Promise<void> {
    await this.db.query(`UPDATE channel_send_log SET released_at = now() WHERE id = $1`, [token]);
  }
}
