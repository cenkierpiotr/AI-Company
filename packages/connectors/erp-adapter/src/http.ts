import { createHash } from 'node:crypto';

export class ErpAdapterError extends Error {
  /** Status HTTP odpowiedzi ERP (gdy blad pochodzi z odpowiedzi); undefined dla bledow sieci/timeoutu/walidacji. */
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
    this.name = 'ErpAdapterError';
  }
}

export type FetchLike = (
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Wymusza https, brak user:pass/portu/IP/localhost oraz host z allowlisty (host == sufiks lub subdomena sufiksu). */
export function assertSafeBaseUrl(raw: string, allowedHostSuffixes: string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ErpAdapterError('niepoprawny adres bazowy ERP');
  }
  if (url.protocol !== 'https:') throw new ErpAdapterError('adres ERP musi uzywac https');
  if (url.username || url.password) throw new ErpAdapterError('adres ERP nie moze zawierac danych logowania');
  if (url.port) throw new ErpAdapterError('adres ERP nie moze miec portu');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    throw new ErpAdapterError('adres ERP nie moze byc IP ani localhost');
  }
  if (!allowedHostSuffixes.some((s) => host === s || host.endsWith(`.${s}`))) {
    throw new ErpAdapterError(`host ${host} spoza allowlisty`);
  }
  return url;
}

/** Wspolny wykonawca zapytan JSON z timeoutem. Komunikat bledu nie zawiera naglowkow ani tokenu. */
async function erpRequestJson(fetchImpl: FetchLike, url: URL, init: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url.toString(), { ...init, signal: ctl.signal } as Parameters<FetchLike>[1]);
    if (!res.ok) throw new ErpAdapterError(`ERP odpowiedzial statusem ${res.status}`, res.status);
    return await res.json();
  } catch (e) {
    if (e instanceof ErpAdapterError) throw e;
    throw new ErpAdapterError(`zapytanie do ERP nie powiodlo sie: ${e instanceof Error ? e.name : 'blad'}`, 0);
  } finally {
    clearTimeout(timer);
  }
}

/** GET JSON z timeoutem. */
export function erpGetJson(fetchImpl: FetchLike, url: URL, headers: Record<string, string>, timeoutMs = 15000): Promise<unknown> {
  return erpRequestJson(fetchImpl, url, { method: 'GET', headers }, timeoutMs);
}

/** POST JSON tylko dla zapytan odczytu, w ktorych API wymaga warunkow w tresci (wFirma `find`: page/limit w `parameters`). */
export function erpPostJson(fetchImpl: FetchLike, url: URL, headers: Record<string, string>, body: unknown, timeoutMs = 15000): Promise<unknown> {
  return erpRequestJson(fetchImpl, url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, timeoutMs);
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function normalizeNip(raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const d = String(raw).replace(/[\s-]/g, '').replace(/^PL/i, '');
  return /^\d{10}$/.test(d) ? d : null;
}

export function nipHash(raw: unknown): string | null {
  const n = normalizeNip(raw);
  return n ? sha256Hex(n) : null;
}

/** Kwota dziesietna ("12.5", "12,50", 12.5) do groszy bez float. */
export function toMinor(value: unknown): number {
  const s = String(value ?? '').trim().replace(',', '.');
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new ErpAdapterError('niepoprawna kwota');
  const frac = (m[2] ?? '').padEnd(2, '0');
  const extra = frac.slice(2);
  let minor = Number(m[1]) * 100 + Number(frac.slice(0, 2));
  if (extra.length > 0 && Number(extra[0]) >= 5) minor += 1;
  if (!Number.isSafeInteger(minor)) throw new ErpAdapterError('kwota poza zakresem');
  return minor;
}

/** Ilosc do ciagu dziesietnego z kropka (max 4 miejsca); ujemna lub niepoprawna rzuca blad. */
export function toQty(value: unknown): string {
  const s = String(value ?? '').trim().replace(',', '.');
  const m = /^(\d{1,14})(?:\.(\d+))?$/.exec(s);
  if (!m) throw new ErpAdapterError('niepoprawna ilosc');
  const frac = (m[2] ?? '').replace(/0+$/, '').slice(0, 4);
  return frac ? `${m[1]}.${frac}` : (m[1] as string);
}

export function isoDay(s: unknown): string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(s)) throw new ErpAdapterError('niepoprawna data');
  return s.slice(0, 10);
}

/** Pomocnik: obiekt lub pusty obiekt. */
export function asRec(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
export function str(v: unknown): string {
  return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
}

/** Wartosci obiektu lub elementy tablicy (wFirma zwraca obiekty z kluczami indeksow). */
export function items(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  return typeof v === 'object' && v !== null ? Object.values(v) : [];
}

export const MAX_PAGES = 200;
export const MAX_SKU = 64;
export const sku64 = (s: string): string => s.slice(0, MAX_SKU);

/** Numer dokumentu zgodny ze schematem kanonicznym (bez spacji i '@'): biale znaki i '@' zamieniane na '_'. */
export const docNo = (s: string): string => s.trim().replace(/[\s@]+/g, '_');
