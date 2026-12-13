import type { SignatureVerifier, VerifiedEvent, VerifyResult, WebhookHeaders } from '../../../webhooks/inbound/verifiers/index.js';
import { bodyHashId, header, hmacHex, safeEqual } from '../../../webhooks/inbound/verifiers/util.js';
import type { DeliveryState } from '../../adapter.js';
import type { RecipientResolver } from '../../telephony/types.js';
import { isMessengerStop, parseJson } from './common.js';
import type { ConversationWindowStore } from './whatsapp.js';

// K21: odbior webhookow Meta (WhatsApp) i Telegrama przez K2. Tresc przychodzaca jest NIEUFNA (untrusted).
export interface MessengerStatusEvent {
  provider: 'whatsapp' | 'telegram';
  messageId: string;
  state: DeliveryState;
  errorCode?: string;
}

/** Wiadomosc przychodzaca: tresc oznaczona taint=untrusted, nie trafia do promptu bez guardrails. */
export interface MessengerInboundEvent {
  provider: 'whatsapp' | 'telegram';
  externalId: string;
  /** Numer (WhatsApp) lub chat_id (Telegram). */
  from: string;
  at: Date;
  taint: 'untrusted';
  text: string | null;
  optOut: boolean;
}

export interface MessengerEventSink {
  status(e: MessengerStatusEvent): Promise<void>;
  inbound(e: MessengerInboundEvent & { recipientRef: string | null }): Promise<void>;
}

// ---------- WhatsApp (Meta) ----------

export interface MetaSignatureVerifierOptions {
  /** App Secret aplikacji Meta (SecretStore). */
  appSecret: string;
}

/** X-Hub-Signature-256: sha256=<hex HMAC-SHA256(app secret, surowe cialo)>. */
export class MetaSignatureVerifier implements SignatureVerifier {
  constructor(private readonly o: MetaSignatureVerifierOptions) {}
  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const h = header(headers, 'x-hub-signature-256');
    if (!h) return { ok: false, reason: 'missing_signature' };
    const m = /^sha256=([0-9a-f]{64})$/i.exec(h.trim());
    if (!m) return { ok: false, reason: 'malformed_signature' };
    if (!safeEqual(m[1]!.toLowerCase(), hmacHex('sha256', this.o.appSecret, rawBody))) return { ok: false, reason: 'bad_signature' };
    // Meta ponawia identyczne cialo: dedup po skrocie ciala.
    return { ok: true, eventId: bodyHashId(rawBody), eventType: 'messages' };
  }
}

/** GET weryfikacji subskrypcji: zwraca hub.challenge przy zgodnym tokenie, inaczej null (odpowiedz 403). */
export function whatsappVerifyChallenge(query: Record<string, string | undefined>, verifyToken: string): string | null {
  if (query['hub.mode'] !== 'subscribe') return null;
  const t = query['hub.verify_token'];
  const c = query['hub.challenge'];
  if (!t || !c || !safeEqual(t, verifyToken)) return null;
  return c;
}

interface WaValue {
  messages?: { id?: string; from?: string; timestamp?: string; type?: string; text?: { body?: string } }[];
  statuses?: { id?: string; status?: string; errors?: { code?: number }[] }[];
}

const WA_STATE: Record<string, DeliveryState> = { sent: 'queued', delivered: 'delivered', read: 'delivered', failed: 'failed' };

export function parseWhatsAppWebhook(raw: Buffer): { statuses: MessengerStatusEvent[]; inbound: MessengerInboundEvent[] } {
  const out = { statuses: [] as MessengerStatusEvent[], inbound: [] as MessengerInboundEvent[] };
  const j = parseJson(raw.toString('utf8')) as { object?: string; entry?: { changes?: { field?: string; value?: WaValue }[] }[] } | null;
  if (j?.object !== 'whatsapp_business_account') return out;
  for (const en of j.entry ?? []) {
    for (const ch of en.changes ?? []) {
      if (ch.field !== 'messages' || !ch.value) continue;
      for (const s of ch.value.statuses ?? []) {
        if (!s.id || !s.status) continue;
        const err = s.errors?.[0]?.code;
        out.statuses.push({ provider: 'whatsapp', messageId: s.id, state: WA_STATE[s.status] ?? 'unknown', ...(err !== undefined ? { errorCode: String(err) } : {}) });
      }
      for (const m of ch.value.messages ?? []) {
        if (!m.id || !m.from) continue;
        const text = m.type === 'text' && typeof m.text?.body === 'string' ? m.text.body : null;
        const sec = Number(m.timestamp);
        out.inbound.push({
          provider: 'whatsapp', externalId: m.id, from: m.from.startsWith('+') ? m.from : `+${m.from}`,
          at: Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000) : new Date(0),
          taint: 'untrusted', text, optOut: text !== null && isMessengerStop(text),
        });
      }
    }
  }
  return out;
}

/** Handler dla registerInboundWebhook (K2). Kazda wiadomosc przychodzaca otwiera okno 24 h. */
export function whatsappWebhookHandler(
  sink: MessengerEventSink, resolver: RecipientResolver, windows?: ConversationWindowStore,
): (e: VerifiedEvent) => Promise<void> {
  return async (e) => {
    const p = parseWhatsAppWebhook(e.rawBody);
    for (const s of p.statuses) await sink.status(s);
    for (const m of p.inbound) {
      const recipientRef = await resolver.refForNumber(m.from);
      if (recipientRef && windows) await windows.recordInbound(recipientRef, m.at);
      await sink.inbound({ ...m, recipientRef });
    }
  };
}

// ---------- Telegram ----------

/** X-Telegram-Bot-Api-Secret-Token ustawiony w setWebhook(secret_token). */
export class TelegramSecretVerifier implements SignatureVerifier {
  constructor(private readonly o: { secretToken: string }) {}
  verify(headers: WebhookHeaders, rawBody: Buffer, _now: Date): VerifyResult {
    const h = header(headers, 'x-telegram-bot-api-secret-token');
    if (!h) return { ok: false, reason: 'missing_signature' };
    if (!safeEqual(h.trim(), this.o.secretToken)) return { ok: false, reason: 'bad_signature' };
    const u = parseJson(rawBody.toString('utf8')) as { update_id?: number } | null;
    if (typeof u?.update_id !== 'number') return { ok: false, reason: 'malformed_body' };
    return { ok: true, eventId: `update:${u.update_id}`, eventType: 'update' };
  }
}

interface TgUpdate { update_id?: number; message?: { message_id?: number; date?: number; text?: string; chat?: { id?: number | string; type?: string } } }

export function parseTelegramUpdate(u: unknown): MessengerInboundEvent | null {
  const m = (u as TgUpdate | null)?.message;
  if (!m || m.chat?.id === undefined || m.message_id === undefined) return null;
  const text = typeof m.text === 'string' ? m.text : null;
  return {
    provider: 'telegram', externalId: `${m.chat.id}:${m.message_id}`, from: String(m.chat.id),
    at: new Date((m.date ?? 0) * 1000), taint: 'untrusted', text, optOut: text !== null && isMessengerStop(text),
  };
}

export async function processTelegramUpdates(
  updates: unknown[], sink: MessengerEventSink, resolver: RecipientResolver,
): Promise<void> {
  for (const u of updates) {
    const ev = parseTelegramUpdate(u);
    if (ev) await sink.inbound({ ...ev, recipientRef: await resolver.refForNumber(ev.from) });
  }
}

export function telegramWebhookHandler(sink: MessengerEventSink, resolver: RecipientResolver): (e: VerifiedEvent) => Promise<void> {
  return async (e) => {
    const u = parseJson(e.rawBody.toString('utf8'));
    if (u) await processTelegramUpdates([u], sink, resolver);
  };
}
