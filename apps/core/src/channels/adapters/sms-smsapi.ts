import { createHmac } from 'node:crypto';
import { ConnectorApiError, mapHttpError, withRetry } from '@acos/connector-sdk';
import type { DeliveryState } from '../adapter.js';
import { RealSmsAdapter, type SendRequest, type SmsGatewayDeps } from './sms-common.js';

// K20: SMSAPI. Dokumentacja: https://www.smsapi.pl/docs (odczyt 2026-12-12).
export const SMSAPI_API_VERSION = 'sms.do (REST, bez wersji w sciezce)';
export const SMSAPI_DOCS_URL = 'https://www.smsapi.pl/docs';

export interface SmsapiOptions extends SmsGatewayDeps {
  /** Nazwa nadawcy zweryfikowana w panelu SMSAPI. */
  from: string;
  /** Nazwa sekretu z tokenem OAuth; domyslnie sms:smsapi:token. */
  tokenSecret?: string;
  /** Nazwa sekretu, z ktorego wyprowadzany jest token w notify_url; domyslnie sms:smsapi:dlr_secret. */
  dlrSecret?: string;
  retry?: { maxAttempts: number; baseMs: number; sleep?: (ms: number) => Promise<void> };
}

/** Stala wartosc w notify_url (SMSAPI nie podpisuje callbackow; dodatkowo zalecana allowlista IP). */
export function smsapiDlrToken(secret: string): string {
  return createHmac('sha256', secret).update('smsapi-dlr-v1').digest('hex').slice(0, 32);
}

// Kody bledow z odpowiedzi JSON: https://www.smsapi.pl/docs (lista bledow), do potwierdzenia na koncie.
function mapSmsapiError(code: number): string {
  if (code === 13 || code === 14) return 'provider_invalid_recipient';
  if (code === 101 || code === 102 || code === 103 || code === 105) return 'provider_unauthorized';
  if (code === 52 || code === 54) return 'provider_rate_limited';
  return 'provider_rejected';
}

const DONE: Record<string, DeliveryState> = {
  QUEUE: 'queued', ACCEPTED: 'queued', SENT: 'queued', DELIVERED: 'delivered',
  UNDELIVERED: 'failed', FAILED: 'failed', EXPIRED: 'failed', REJECTED: 'failed', STOP: 'failed', SKIP: 'failed',
};
/** Mapowanie status_name z DLR na stan domenowy; nieznane = unknown (fail safe). */
export function mapSmsapiStatus(name: string): DeliveryState {
  return DONE[name.trim().toUpperCase()] ?? 'unknown';
}

export class SmsapiSmsAdapter extends RealSmsAdapter {
  constructor(private readonly o: SmsapiOptions) {
    super('sms', 670, o);
  }

  protected async dispatch(r: SendRequest): Promise<string> {
    const token = (await this.o.secrets.get(this.o.tokenSecret ?? 'sms:smsapi:token')).toString('utf8');
    const p = new URLSearchParams({
      to: r.to.slice(1), message: r.text, from: this.o.from, format: 'json', idx: r.key, check_idx: '1',
    });
    if (this.o.notifyUrl) {
      const dlr = (await this.o.secrets.get(this.o.dlrSecret ?? 'sms:smsapi:dlr_secret')).toString('utf8');
      const u = new URL(this.o.notifyUrl);
      u.searchParams.set('k', smsapiDlrToken(dlr));
      p.set('notify_url', u.toString());
    }
    // idx + check_idx=1 czyni zapis idempotentnym (blad 53 = juz przyjete), wiec retry jest bezpieczny.
    const res = await withRetry(
      async () => {
        const x = await this.o.transport.request({
          method: 'POST',
          path: '/sms.do',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded' },
          body: p.toString(),
        });
        const json = parse(x.body);
        if (x.status >= 400 && json?.error === undefined) {
          throw new ConnectorApiError(mapHttpError('smsapi', x.status, x.headers, r.key, 'wysylka SMS'));
        }
        return json;
      },
      { maxAttempts: this.o.retry?.maxAttempts ?? 3, baseMs: this.o.retry?.baseMs ?? 200, idempotent: true,
        ...(this.o.retry?.sleep ? { sleep: this.o.retry.sleep } : {}) },
    );
    if (res?.error !== undefined) {
      if (Number(res.error) === 53) return `smsapi:${r.key}`; // powtorzony idx: wiadomosc juz przyjeta
      throw Object.assign(new Error('smsapi_error'), { reasonCode: mapSmsapiError(Number(res.error)) });
    }
    const item = res?.list?.[0];
    if (!item?.id) throw Object.assign(new Error('smsapi_empty'), { reasonCode: 'provider_unknown_error' });
    return String(item.id);
  }

  // SMSAPI: stan wylacznie z callbacku DLR (applyDlr); brak odpytywania.
  protected async fetchState(): Promise<DeliveryState> {
    return 'unknown';
  }
}

interface SmsapiJson { error?: number; list?: { id?: string }[] }
function parse(b: string): SmsapiJson | null {
  try {
    return JSON.parse(b) as SmsapiJson;
  } catch {
    return null;
  }
}

export function createSmsapiAdapter(o: SmsapiOptions): SmsapiSmsAdapter {
  return new SmsapiSmsAdapter(o);
}
