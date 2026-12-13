import { ConnectorApiError, mapHttpError, type HttpResponse } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { isValidIban, normalizeIban } from './iban.js';
import {
  formatMinor,
  readSecret,
  requestIdFromKey,
  type PaymentInitStatus,
  type PaymentInitiationRequest,
  type PaymentStatusResult,
  type PisDeps,
  type PisProtocol,
} from './psd2-types.js';

/** Wersja API w sciezce. Dokumentacja: Berlin Group NextGenPSD2 XS2A Implementation Guidelines 1.3.x. */
export const BERLIN_GROUP_API_VERSION = 'v1';
export const BERLIN_GROUP_DOCS = 'https://www.berlin-group.org/nextgenpsd2-downloads';
/** Opcjonalny token PSU/TPP (Bearer), tylko gdy ASPSP go wymaga. */
export const BG_TOKEN_SECRET = 'bank-exec/psd2-bearer-token';

export interface BerlinGroupOptions {
  /** TPP-Redirect-URI (po udanym SCA). */
  redirectUri: string;
  /** TPP-Nok-Redirect-URI (po nieudanym SCA). */
  nokRedirectUri: string;
  /** Produkt platnosci; EUR domyslnie sepa-credit-transfers, inne waluty wymagaja jawnej wartosci. */
  product?: string;
  /** PSU-IP-Address (adres klienta, jesli dostepny). */
  psuIpAddress?: string;
}

const PRODUCT = /^[a-z0-9-]{3,64}$/;

/** Mapowanie transactionStatus (ISO 20022) na status znormalizowany. */
export function mapBerlinGroupStatus(ts: string, hasRedirect: boolean): PaymentInitStatus {
  switch (ts) {
    case 'RCVD':
      return hasRedirect ? 'awaiting_authorization' : 'pending';
    case 'ACSC':
    case 'ACCC':
      return 'executed';
    case 'RJCT':
      return 'rejected';
    case 'CANC':
      return 'cancelled';
    default:
      return 'pending'; // PDNG, ACTC, ACCP, ACSP, ACWC, ACWP
  }
}

export class BerlinGroupPisProtocol implements PisProtocol {
  readonly kind = 'berlin-group' as const;
  private readonly corr: () => string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  /** providerRef -> produkt, bo sciezka statusu zawiera produkt. */
  private readonly products = new Map<string, string>();

  constructor(
    private readonly deps: PisDeps,
    private readonly opts: BerlinGroupOptions,
  ) {
    this.corr = deps.correlationId ?? (() => 'bg-pis');
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxAttempts = deps.maxAttempts ?? 3;
  }

  private productFor(req: PaymentInitiationRequest): string {
    const p = this.opts.product ?? (req.currency === 'EUR' ? 'sepa-credit-transfers' : undefined);
    if (p === undefined || !PRODUCT.test(p)) {
      throw new ConnectorApiError(
        createError({ code: 'VALIDATION_FAILED', message: 'bank-exec: dla waluty innej niz EUR podaj jawny produkt platnosci', correlation_id: this.corr() }),
      );
    }
    return p;
  }

  private async headers(requestId: string, extra: Record<string, string>): Promise<Record<string, string>> {
    const h: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json', 'x-request-id': requestId, ...extra };
    const token = await readSecret(this.deps.secrets, BG_TOKEN_SECRET);
    if (token !== null) h['authorization'] = `Bearer ${token}`;
    if (this.opts.psuIpAddress !== undefined) h['psu-ip-address'] = this.opts.psuIpAddress;
    return h;
  }

  /** Retry tylko przy 429 (zadanie nie zostalo przetworzone); 5xx/timeout przy POST nie sa powtarzane automatycznie. */
  private async postOnce(path: string, body: string, headers: Record<string, string>): Promise<HttpResponse> {
    const signed = this.deps.signer ? await this.deps.signer.sign({ method: 'POST', path, body }) : {};
    for (let attempt = 0; ; attempt++) {
      const res = await this.deps.transport.request({ method: 'POST', path, headers: { ...headers, ...signed }, body });
      if (res.status === 429 && attempt + 1 < this.maxAttempts) {
        const ra = Number(res.headers['retry-after']);
        await this.sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 200 * 2 ** attempt);
        continue;
      }
      return res;
    }
  }

  async submit(req: PaymentInitiationRequest, requestId: string) {
    if (!isValidIban(req.debtorIban) || !isValidIban(req.creditorIban)) {
      throw new ConnectorApiError(createError({ code: 'VALIDATION_FAILED', message: 'bank-exec: niepoprawny IBAN', correlation_id: this.corr() }));
    }
    const product = this.productFor(req);
    const path = `/${BERLIN_GROUP_API_VERSION}/payments/${product}`;
    const body = JSON.stringify({
      endToEndIdentification: req.endToEndId,
      debtorAccount: { iban: normalizeIban(req.debtorIban) },
      instructedAmount: { currency: req.currency, amount: formatMinor(req.amountMinor) },
      creditorAccount: { iban: normalizeIban(req.creditorIban) },
      creditorName: req.creditorName,
      remittanceInformationUnstructured: req.title,
      ...(req.executionDate !== undefined ? { requestedExecutionDate: req.executionDate } : {}),
    });
    const headers = await this.headers(requestId, {
      'tpp-redirect-preferred': 'true',
      'tpp-redirect-uri': this.opts.redirectUri,
      'tpp-nok-redirect-uri': this.opts.nokRedirectUri,
    });
    const res = await this.postOnce(path, body, headers);
    if (res.status !== 201 && res.status !== 200) {
      throw new ConnectorApiError(mapHttpError('berlin-group-pis', res.status, res.headers, this.corr(), 'inicjowanie platnosci'));
    }
    const parsed = parseInitResponse(res.body);
    if (parsed === null) {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: nieoczekiwana odpowiedz banku', correlation_id: this.corr() }));
    }
    this.products.set(parsed.paymentId, product);
    const authorizationUrl = parsed.scaRedirect;
    return {
      providerRef: parsed.paymentId,
      status: mapBerlinGroupStatus(parsed.transactionStatus, authorizationUrl !== undefined),
      ...(authorizationUrl !== undefined ? { authorizationUrl } : {}),
    };
  }

  /** Berlin Group: po SCA nie ma kodu do wymiany; zwraca biezacy status. */
  async complete(providerRef: string) {
    const s = await this.status(providerRef);
    return { providerRef, status: s.status };
  }

  async status(providerRef: string): Promise<PaymentStatusResult> {
    const product = this.products.get(providerRef) ?? this.opts.product ?? 'sepa-credit-transfers';
    const path = `/${BERLIN_GROUP_API_VERSION}/payments/${product}/${encodeURIComponent(providerRef)}/status`;
    const headers = await this.headers(requestIdFromKey(`status|${providerRef}`), {});
    let res: HttpResponse | undefined;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      res = await this.deps.transport.request({ method: 'GET', path, headers });
      const retriable = res.status === 429 || res.status >= 500;
      if (!retriable) break;
      const ra = Number(res.headers['retry-after']);
      if (attempt + 1 < this.maxAttempts) await this.sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 200 * 2 ** attempt);
    }
    if (res === undefined || res.status !== 200) {
      throw new ConnectorApiError(mapHttpError('berlin-group-pis', res?.status ?? 503, res?.headers ?? {}, this.corr(), 'status platnosci'));
    }
    const ts = parseStatus(res.body);
    if (ts === null) {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: nieoczekiwana odpowiedz statusu', correlation_id: this.corr() }));
    }
    return { providerRef, status: mapBerlinGroupStatus(ts, false), providerStatus: ts };
  }
}

function parseInitResponse(body: string): { paymentId: string; transactionStatus: string; scaRedirect?: string } | null {
  try {
    const j = JSON.parse(body) as { paymentId?: unknown; transactionStatus?: unknown; _links?: { scaRedirect?: { href?: unknown } } };
    if (typeof j.paymentId !== 'string' || typeof j.transactionStatus !== 'string') return null;
    const href = j._links?.scaRedirect?.href;
    return { paymentId: j.paymentId, transactionStatus: j.transactionStatus, ...(typeof href === 'string' ? { scaRedirect: href } : {}) };
  } catch {
    return null;
  }
}

function parseStatus(body: string): string | null {
  try {
    const j = JSON.parse(body) as { transactionStatus?: unknown };
    return typeof j.transactionStatus === 'string' ? j.transactionStatus : null;
  } catch {
    return null;
  }
}
