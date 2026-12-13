// K5: realny transport zapisu do KSeF 2.0 (sesja interaktywna online). Zbudowany wg dokumentacji MF,
// niezweryfikowany na zywo (brak tokenu i srodowiska testowego).
// Zrodla (odczyt 2026-12-12): https://github.com/CIRFMF/ksef-docs/blob/main/sesja-interaktywna.md,
// .../faktury/sesje/sesja-sprawdzenie-stanu-i-pobranie-upo.md, .../offline/korekta-techniczna.md,
// OpenAPI https://api-test.ksef.mf.gov.pl/docs/v2/openapi.json (build 2.11.0).
import { createHash } from 'node:crypto';
import { ConnectorApiError, mapHttpError, withRetry, type HttpRequest, type HttpResponse } from '@acos/connector-sdk';
import { checkFa3Structure } from './fa3-check.js';
import { KsefWriteError, type KsefWriteTransport } from './index.js';

/** Wersja API MF (zbudowana wg OpenAPI 2.11.0); sciezki zaczynaja sie od /v2 w baseUrl. Dok.: https://api-test.ksef.mf.gov.pl/docs/v2 */
export const KSEF_WRITE_API_VERSION = '2.11.0';
export const KSEF_API_DOCS_URL = 'https://api-test.ksef.mf.gov.pl/docs/v2/index.html';
/** Dokumentowany naglowek: bledy w formacie Problem Details. Wysylany w kazdym zadaniu. */
export const KSEF_ERROR_FORMAT_HEADER = { 'x-error-format': 'problem-details' } as const;

/** Zadanie z sesja (Bearer) i odnawianiem po 401; w produkcji `KsefApiSource.request` z pakietu ksef-read. */
export interface KsefAuthedRequester {
  request(req: HttpRequest): Promise<HttpResponse>;
}

/** Szyfrowanie sesji (AES-256-CBC + RSA-OAEP); w produkcji `createSessionCrypto(cert)` z ksef-read. */
export interface KsefSessionCrypto {
  encryption: { encryptedSymmetricKey: string; initializationVector: string };
  encryptInvoice(xml: string): {
    invoiceHash: string;
    invoiceSize: number;
    encryptedInvoiceHash: string;
    encryptedInvoiceSize: number;
    encryptedInvoiceContent: string;
  };
}

export interface HttpKsefWriteOptions {
  /** Buduje klienta z sesja dla danego tokenu KSeF (token nigdy nie jest logowany ani zapisywany). */
  requesterFor: (token: string) => KsefAuthedRequester;
  /** Swiezy kontekst szyfrowania na kazda sesje. */
  newCrypto: () => Promise<KsefSessionCrypto>;
  sleep?: (ms: number) => Promise<void>;
  /** Odstep miedzy odpytaniami statusu faktury (domyslnie 1000 ms). */
  pollMs?: number;
  /** Maks. liczba odpytan statusu (domyslnie 30). */
  maxPolls?: number;
  retry?: { maxAttempts: number; baseMs: number };
  /** Tryb offline24/offline/awaryjny: faktura wystawiona wczesniej, wysylana jako offlineMode=true. */
  offlineMode?: boolean;
  /** Korekta techniczna odrzuconej faktury offline: SHA-256 (Base64) pierwotnego pliku. Tylko z offlineMode. */
  hashOfCorrectedInvoice?: string;
  correlationId?: () => string;
}

interface InvoiceStatus {
  status: { code: number; description?: string; extensions?: Record<string, string | null> | null };
  ksefNumber?: string;
}
type Guard<T> = (v: unknown) => T | undefined;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const refGuard: Guard<{ referenceNumber: string }> = (v) =>
  isObj(v) && typeof v['referenceNumber'] === 'string' ? { referenceNumber: v['referenceNumber'] } : undefined;
const statusGuard: Guard<InvoiceStatus> = (v) => {
  if (!isObj(v) || !isObj(v['status']) || typeof v['status']['code'] !== 'number') return undefined;
  const st = v['status'];
  const ext = isObj(st['extensions']) ? (st['extensions'] as Record<string, string | null>) : null;
  return {
    status: { code: st['code'] as number, ...(typeof st['description'] === 'string' ? { description: st['description'] } : {}), extensions: ext },
    ...(typeof v['ksefNumber'] === 'string' ? { ksefNumber: v['ksefNumber'] } : {}),
  };
};
const SessionOpen = refGuard;
const SendResp = refGuard;
const InvoiceStatus = statusGuard;

/** Statusy trwajace: 100 przyjeta do przetwarzania, 150 w toku. 200 sukces, 440 duplikat, reszta odrzucenie. */
const PENDING = new Set([100, 150]);

export class HttpKsefWriteTransport implements KsefWriteTransport {
  private readonly done = new Map<string, { ksefNumber: string; upoXml: string }>();
  private seq = 0;

  constructor(private readonly o: HttpKsefWriteOptions) {}

  private cid(): string {
    return this.o.correlationId?.() ?? `ksef-write-${++this.seq}`;
  }

  private async call(req: HttpRequest, requester: KsefAuthedRequester, what: string, idempotent: boolean): Promise<HttpResponse> {
    const run = async (): Promise<HttpResponse> => {
      const res = await requester.request({
        ...req,
        headers: { ...KSEF_ERROR_FORMAT_HEADER, ...(req.headers ?? {}), ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      });
      if (res.status < 200 || res.status >= 300) {
        throw new ConnectorApiError(mapHttpError('KSeF', res.status, res.headers, this.cid(), what));
      }
      return res;
    };
    return withRetry(run, { ...(this.o.retry ?? { maxAttempts: 3, baseMs: 500 }), idempotent, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) });
  }

  private json<T>(res: HttpResponse, guard: Guard<T>, what: string): T {
    let raw: unknown;
    try {
      raw = JSON.parse(res.body);
    } catch {
      raw = undefined;
    }
    const p = guard(raw);
    if (p === undefined) throw new ConnectorApiError(mapHttpError('KSeF', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
    return p;
  }

  async submit(token: string, xml: string, idempotencyKey: string): Promise<{ ksefNumber: string; upoXml: string; reused: boolean }> {
    if (token.length === 0) throw new KsefWriteError('NO_TOKEN');
    const prior = this.done.get(idempotencyKey);
    if (prior !== undefined) return { ...prior, reused: true };

    const chk = checkFa3Structure(xml);
    if (!chk.ok) throw new KsefWriteError('REJECTED', `faktura niezgodna ze struktura FA(3): ${chk.problems.join('; ')}`);
    if (this.o.hashOfCorrectedInvoice !== undefined && this.o.offlineMode !== true) {
      throw new KsefWriteError('REJECTED', 'korekta techniczna wymaga offlineMode=true');
    }

    const rq = this.o.requesterFor(token);
    const crypto = await this.o.newCrypto();
    const sleep = this.o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

    const open = this.json(
      await this.call(
        { method: 'POST', path: '/sessions/online', body: JSON.stringify({ formCode: { systemCode: 'FA (3)', schemaVersion: '1-0E', value: 'FA' }, encryption: crypto.encryption }) },
        rq,
        'otwarcie sesji',
        false,
      ),
      SessionOpen,
      'otwarcie sesji',
    ).referenceNumber;

    try {
      const enc = crypto.encryptInvoice(xml);
      const send = this.json(
        await this.call(
          {
            method: 'POST',
            path: `/sessions/online/${open}/invoices`,
            body: JSON.stringify({
              ...enc,
              ...(this.o.offlineMode === true ? { offlineMode: true } : {}),
              ...(this.o.hashOfCorrectedInvoice !== undefined ? { hashOfCorrectedInvoice: this.o.hashOfCorrectedInvoice } : {}),
            }),
          },
          rq,
          'wysylka faktury',
          // Powtorzenie wysylki jest bezpieczne: KSeF wykrywa duplikat po skrocie pliku (status 440), bez drugiego numeru.
          true,
        ),
        SendResp,
        'wysylka faktury',
      ).referenceNumber;

      const max = this.o.maxPolls ?? 30;
      for (let i = 0; i < max; i++) {
        const st = this.json(await this.call({ method: 'GET', path: `/sessions/${open}/invoices/${send}` }, rq, 'status faktury', true), InvoiceStatus, 'status faktury');
        const code = st.status.code;
        if (PENDING.has(code)) {
          await sleep(this.o.pollMs ?? 1000);
          continue;
        }
        if (code === 200 && st.ksefNumber !== undefined) {
          const upo = await this.call({ method: 'GET', path: `/sessions/${open}/invoices/${send}/upo`, headers: { accept: 'application/xml' } }, rq, 'pobranie UPO', true);
          return this.remember(idempotencyKey, st.ksefNumber, upo.body, false);
        }
        if (code === 440) {
          const ext = st.status.extensions ?? {};
          const nr = ext['originalKsefNumber'];
          const sess = ext['originalSessionReferenceNumber'];
          if (nr && sess) {
            const upo = await this.call({ method: 'GET', path: `/sessions/${sess}/invoices/ksef/${nr}/upo`, headers: { accept: 'application/xml' } }, rq, 'UPO duplikatu', true);
            return this.remember(idempotencyKey, nr, upo.body, true);
          }
          throw new KsefWriteError('REJECTED', 'duplikat faktury (440) bez numeru oryginalu');
        }
        throw new KsefWriteError('REJECTED', `KSeF odrzucil fakture: status ${code} ${st.status.description ?? ''}`.trim());
      }
      throw new KsefWriteError('PROCESSING_TIMEOUT', `status faktury nie osiagnal wyniku po ${max} odpytaniach`);
    } finally {
      // Sesja zawsze zamykana (zbiorcze UPO); blad zamkniecia nie maskuje wyniku wysylki.
      await this.call({ method: 'POST', path: `/sessions/online/${open}/close` }, rq, 'zamkniecie sesji', false).catch(() => undefined);
    }
  }

  private remember(key: string, ksefNumber: string, upoXml: string, reused: boolean) {
    this.done.set(key, { ksefNumber, upoXml });
    return { ksefNumber, upoXml, reused };
  }
}

/** Skrot SHA-256 w Base64 (do hashOfCorrectedInvoice). */
export function sha256Base64(xml: string): string {
  return createHash('sha256').update(xml, 'utf8').digest('base64');
}
