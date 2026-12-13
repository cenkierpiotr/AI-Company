import { createHash } from 'node:crypto';
import {
  ConnectorApiError,
  mapHttpError,
  withRetry,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from '@acos/connector-sdk';
import type { CarrierStatus, PickupReceipt, PickupRequest } from '@acos/connector-carrier';

/** Magazyn idempotencji. Produkcyjnie: tabela w Postgresie (Z1); domyslnie pamiec procesu. */
export interface IdempotencyStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly m = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.m.get(key);
  }
  async set(key: string, value: string): Promise<void> {
    this.m.set(key, value);
  }
}

/** Tresc z zewnatrz jest nieufna: bez znakow sterujacych, ograniczona dlugosc, nigdy nie trafia do promptu bez guardrails. */
export function sanitizeExternalText(s: unknown, max = 200): string | undefined {
  if (typeof s !== 'string') return undefined;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, max) : undefined;
}

export const enc = (s: string): string => encodeURIComponent(s);

export function lowerHeaders(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export function shortHash(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 12);
}

/** Wyjatek oznaczajacy blad, ktorego withRetry nie ma powtarzac. */
class NoRetry extends Error {
  constructor(public readonly inner: unknown) {
    super('no-retry');
  }
}

export interface CallContext {
  transport: HttpTransport;
  service: string;
  correlationId: () => string;
  retry?: { maxAttempts: number; baseMs: number };
  sleep?: ((ms: number) => Promise<void>) | undefined;
}

/**
 * Wywolanie z mapowaniem bledow. Odczyty (`retryable`) powtarzane przy 429/5xx/timeout; zapisy bez serwerowej
 * idempotencji powtarzane wylacznie po 429 (zadanie odrzucone, brak skutku).
 * `classify` pozwala dostawcy zamienic odpowiedz nie-2xx na wlasny blad (np. SOAP Fault).
 */
export async function guardedCall(
  c: CallContext,
  req: HttpRequest,
  what: string,
  retryable: boolean,
  classify?: (res: HttpResponse) => number,
): Promise<HttpResponse> {
  const once = async (): Promise<HttpResponse> => {
    const res = await c.transport.request(req);
    if (res.status >= 200 && res.status < 300) return res;
    const status = classify ? classify(res) : res.status;
    const err = new ConnectorApiError(mapHttpError(c.service, status, lowerHeaders(res.headers), c.correlationId(), what));
    if (!retryable && err.actionable.code !== 'RATE_LIMITED') throw new NoRetry(err);
    throw err;
  };
  try {
    return await withRetry(once, { ...(c.retry ?? { maxAttempts: 3, baseMs: 200 }), idempotent: true, ...(c.sleep ? { sleep: c.sleep } : {}) });
  } catch (e) {
    if (e instanceof NoRetry) throw e.inner;
    throw e;
  }
}

export function fail(c: CallContext, status: number, what: string): ConnectorApiError {
  return new ConnectorApiError(mapHttpError(c.service, status, {}, c.correlationId(), what));
}

/**
 * Zlecenie odbioru: ani DPD (packagesPickupCallV4), ani GLS (zbiorka sporadyczna) nie sa tu wolane, bo wymagaja danych
 * konta (adres odbioru, okno czasowe), ktorych `PickupRequest` nie niesie. Rejestrujemy zlecenie lokalnie (idempotentnie)
 * jako `requested`; faktyczne wywolanie to osobne zadanie po zatwierdzeniu czlowieka (patrz docs).
 */
export async function recordPickup(store: IdempotencyStore, req: PickupRequest, prefix: string): Promise<PickupReceipt> {
  if (!Number.isInteger(req.parcels) || req.parcels < 1) throw new Error('liczba paczek musi byc dodatnia calkowita');
  const k = `pickup:${req.idempotencyKey}`;
  const known = await store.get(k);
  if (known !== undefined) return { pickupRef: known, reused: true };
  const ref = `${prefix}-pickup-${shortHash(req.idempotencyKey)}`;
  await store.set(k, ref);
  return { pickupRef: ref, reused: false };
}

export function pickupStatus(ref: string, prefix: string): CarrierStatus {
  return ref.startsWith(`${prefix}-pickup-`) ? 'requested' : 'unknown';
}

export function validateShipment(req: { parcels: Array<{ weightGrams: number }> }): void {
  if (req.parcels.length < 1) throw new Error('przesylka wymaga co najmniej jednej paczki');
  if (req.parcels.some((p) => !(p.weightGrams > 0))) throw new Error('waga paczki musi byc dodatnia');
}
