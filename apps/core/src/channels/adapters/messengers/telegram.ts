import { isWithinPollingWindow, type HttpTransport, type SecretStore } from '@acos/connector-sdk';
import type { DeliveryState } from '../../adapter.js';
import { RealMessengerAdapter, bodyText, parseJson, postOnce, type MessengerDeps } from './common.js';

// K21: Telegram Bot API. Dokumentacja: https://core.telegram.org/bots/api (odczyt 2026-12-12).
// Bot API nie ma wersji w sciezce; zmiany sa w changelogu strony.
export const TELEGRAM_API_VERSION = 'Bot API (bez wersji w sciezce, changelog na stronie dokumentacji)';
export const TELEGRAM_DOCS_URL = 'https://core.telegram.org/bots/api';
export const TELEGRAM_MAX_TEXT = 4096;
const TOKEN_SECRET = 'messengers:telegram:bot_token';

export interface TelegramOptions extends MessengerDeps {
  tokenSecret?: string;
}

function errMap(status: number, j: unknown): { reasonCode?: string; retryAfterSec?: number } {
  const p = (j as { parameters?: { retry_after?: number }; description?: string } | null) ?? {};
  const ra = p.parameters?.retry_after;
  if (status === 429) return { reasonCode: 'provider_rate_limited', ...(ra ? { retryAfterSec: ra } : {}) };
  if (status === 401) return { reasonCode: 'provider_unauthorized' };
  if (status === 403) return { reasonCode: 'provider_rejected' }; // bot zablokowany przez uzytkownika
  if (status === 400 && /chat not found|user not found|PEER_ID_INVALID/i.test(p.description ?? '')) {
    return { reasonCode: 'provider_invalid_recipient' };
  }
  return {};
}

export class TelegramAdapter extends RealMessengerAdapter {
  constructor(private readonly o: TelegramOptions) {
    super('telegram', o);
  }

  protected checkBody(body: unknown): string | null {
    const t = bodyText(body);
    return t !== null && t.length <= TELEGRAM_MAX_TEXT ? null : 'telegram_body_invalid';
  }

  protected async dispatch(chatId: string, payload: unknown, key: string): Promise<{ ref: string; state: DeliveryState }> {
    const token = (await this.o.secrets.get(this.o.tokenSecret ?? TOKEN_SECRET)).toString('utf8');
    const res = (await postOnce(
      this.o,
      { method: 'POST', path: `/bot${token}/sendMessage`, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: bodyText(payload) }) },
      'telegram', key, errMap,
    )) as { ok?: boolean; result?: { message_id?: number } } | null;
    const id = res?.result?.message_id;
    if (res?.ok !== true || id === undefined) throw Object.assign(new Error('tg_empty'), { reasonCode: 'provider_unknown_error' });
    // Telegram nie wysyla potwierdzen doreczenia botom: przyjecie przez serwer = 'delivered' (najlepszy dostepny sygnal).
    return { ref: `${chatId}:${id}`, state: 'delivered' };
  }
}

export function createTelegramAdapter(o: TelegramOptions): TelegramAdapter {
  return new TelegramAdapter(o);
}

interface TgCall { transport: HttpTransport; secrets: SecretStore; tokenSecret?: string }

async function tg(c: TgCall, method: string, body: unknown): Promise<unknown> {
  const token = (await c.secrets.get(c.tokenSecret ?? TOKEN_SECRET)).toString('utf8');
  const res = await c.transport.request({
    method: 'POST', path: `/bot${token}/${method}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = parseJson(res.body) as { ok?: boolean; result?: unknown; error_code?: number } | null;
  if (res.status >= 400 || j?.ok !== true) {
    throw Object.assign(new Error('telegram_error'), { reasonCode: errMap(res.status, j).reasonCode ?? 'provider_unknown_error' });
  }
  return j.result;
}

/** Rejestracja webhooka (jednorazowa konfiguracja przez Z1). secret_token wraca w X-Telegram-Bot-Api-Secret-Token. */
export async function telegramSetWebhook(c: TgCall, o: { url: string; secretToken: string; allowedUpdates?: string[] }): Promise<void> {
  if (!/^https:\/\//.test(o.url)) throw new Error('webhook Telegrama wymaga HTTPS');
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(o.secretToken)) throw new Error('secret_token: 1-256 znakow A-Za-z0-9_-');
  await tg(c, 'setWebhook', {
    url: o.url, secret_token: o.secretToken, allowed_updates: o.allowedUpdates ?? ['message'],
  });
}

/**
 * getUpdates (alternatywa dla webhooka; nie dziala przy ustawionym webhooku). Krotki polling,
 * tylko w oknie dziennym (cisza nocna): poza nim zwraca pusta liste bez zapytania.
 */
export async function telegramGetUpdates(
  c: TgCall & { now?: () => Date },
  o: { offset?: number; limit?: number } = {},
): Promise<{ updates: unknown[]; nextOffset: number | undefined }> {
  // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
  if (!isWithinPollingWindow((c.now ?? (() => new Date()))())) return { updates: [], nextOffset: o.offset };
  const r = (await tg(c, 'getUpdates', {
    timeout: 0, limit: o.limit ?? 100, allowed_updates: ['message'], ...(o.offset !== undefined ? { offset: o.offset } : {}),
  })) as { update_id: number }[];
  const last = r.at(-1)?.update_id;
  return { updates: r, nextOffset: last !== undefined ? last + 1 : o.offset };
}
