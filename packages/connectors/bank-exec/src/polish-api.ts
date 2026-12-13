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

/** Wersja w sciezkach: PolishAPI 3.0 (ZBP), sciezki /v3_0.1/... Dokumentacja: https://docs.polishapi.org/ver3.0/PolishAPI-ver3_0.yaml */
export const POLISH_API_VERSION = 'v3_0.1';
export const POLISH_API_DOCS = 'https://www.polishapi.org/pl/';
export const PA_ACCESS_TOKEN_SECRET = 'bank-exec/polishapi-access-token';

export interface PolishApiOptions {
  /** client_id TPP (wydawany przy rejestracji u ASPSP). */
  clientId: string;
  /** tppId w requestHeader. */
  tppId: string;
  redirectUri: string;
  userAgent?: string;
  ipAddress?: string;
  /** Okres waznosci zgody (ISO date-time), domyslnie +15 min od now(). */
  scopeTimeLimitMinutes?: number;
}

/** Mapowanie generalStatus PolishAPI (enum ze specyfikacji) na status znormalizowany. */
export function mapPolishApiStatus(s: string): PaymentInitStatus {
  switch (s) {
    case 'done':
      return 'executed';
    case 'rejected':
      return 'rejected';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'pending'; // submitted, pending, scheduled
  }
}

export class PolishApiPisProtocol implements PisProtocol {
  readonly kind = 'polish-api' as const;
  private readonly corr: () => string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly now: () => Date;

  constructor(
    private readonly deps: PisDeps,
    private readonly opts: PolishApiOptions,
  ) {
    this.corr = deps.correlationId ?? (() => 'pa-pis');
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxAttempts = deps.maxAttempts ?? 3;
    // eslint-disable-next-line no-restricted-syntax -- domyslny zegar systemowy; testy wstrzykuja wlasny
    this.now = deps.now ?? (() => new Date());
  }

  private header(requestId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      requestId,
      userAgent: this.opts.userAgent ?? 'acos-bank-exec',
      ...(this.opts.ipAddress !== undefined ? { ipAddress: this.opts.ipAddress } : {}),
      sendDate: this.now().toISOString(),
      tppId: this.opts.tppId,
      ...extra,
    };
  }

  private async post(path: string, payload: unknown, requestId: string, bearer?: string): Promise<HttpResponse> {
    const body = JSON.stringify(payload);
    // PolishAPI: X-JWS-SIGNATURE (detached JWS) jest wymagany w kazdym zadaniu.
    if (this.deps.signer === undefined) {
      throw new ConnectorApiError(createError({ code: 'VALIDATION_FAILED', message: 'bank-exec: PolishAPI wymaga podpisu JWS (RequestSigner)', correlation_id: this.corr() }));
    }
    const signed = await this.deps.signer.sign({ method: 'POST', path, body });
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      'accept-encoding': 'gzip',
      'x-request-id': requestId,
      ...signed,
      ...(bearer !== undefined ? { authorization: `Bearer ${bearer}` } : {}),
    };
    for (let attempt = 0; ; attempt++) {
      const res = await this.deps.transport.request({ method: 'POST', path, headers, body });
      if (res.status === 429 && attempt + 1 < this.maxAttempts) {
        const ra = Number(res.headers['retry-after']);
        await this.sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 200 * 2 ** attempt);
        continue;
      }
      return res;
    }
  }

  private fail(res: HttpResponse, what: string): never {
    throw new ConnectorApiError(mapHttpError('polishapi-pis', res.status, res.headers, this.corr(), what));
  }

  private transferBody(req: PaymentInitiationRequest) {
    return {
      recipient: { accountNumber: normalizeIban(req.creditorIban), nameAddress: { value: [req.creditorName.slice(0, 35)] } },
      sender: { accountNumber: normalizeIban(req.debtorIban) },
      transferData: { description: req.title.slice(0, 140), amount: formatMinor(req.amountMinor), currency: req.currency, ...(req.executionDate !== undefined ? { executionDate: req.executionDate } : {}) },
      deliveryMode: 'StandardD1',
      system: 'Elixir',
      hold: false,
      executionMode: req.executionDate !== undefined ? 'FutureDated' : 'Immediate',
      splitPayment: req.splitPayment === true,
    };
  }

  /** Etap 1: zadanie kodu autoryzacji OAuth2 (scope pis); zwraca aspspRedirectUri. state = tppTransactionId. */
  async submit(req: PaymentInitiationRequest, requestId: string) {
    if (!isValidIban(req.debtorIban) || !isValidIban(req.creditorIban)) {
      throw new ConnectorApiError(createError({ code: 'VALIDATION_FAILED', message: 'bank-exec: niepoprawny IBAN', correlation_id: this.corr() }));
    }
    const state = req.idempotencyKey.slice(0, 64);
    const limit = new Date(this.now().getTime() + (this.opts.scopeTimeLimitMinutes ?? 15) * 60_000).toISOString();
    const payload = {
      requestHeader: this.header(requestId),
      response_type: 'code',
      client_id: this.opts.clientId,
      redirect_uri: this.opts.redirectUri,
      scope: 'pis',
      scope_details: {
        privilegeList: [{ 'pis:domestic': { scopeUsageLimit: 'single', ...this.transferBody(req) } }],
        scopeGroupType: 'pis',
        consentId: state,
        scopeTimeLimit: limit,
        throttlingPolicy: 'psd2Regulatory',
      },
      state,
    };
    const res = await this.post(`/${POLISH_API_VERSION}/auth/${POLISH_API_VERSION}/authorize`, payload, requestId);
    if (res.status !== 200) this.fail(res, 'autoryzacja platnosci');
    let uri: unknown;
    try {
      uri = (JSON.parse(res.body) as { aspspRedirectUri?: unknown }).aspspRedirectUri;
    } catch {
      uri = undefined;
    }
    if (typeof uri !== 'string') {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: nieoczekiwana odpowiedz banku', correlation_id: this.corr() }));
    }
    return { providerRef: state, status: 'awaiting_authorization' as const, authorizationUrl: uri };
  }

  /** Etap 2 (po SCA): wymiana kodu na token i wywolanie /payments/domestic z tokenem w requestHeader. */
  async complete(providerRef: string, authorizationCode: string, pending: PaymentInitiationRequest, requestId: string) {
    const tokenRes = await this.post(
      `/${POLISH_API_VERSION}/auth/${POLISH_API_VERSION}/token`,
      { requestHeader: { requestId, sendDate: this.now().toISOString(), tppId: this.opts.tppId }, grant_type: 'authorization_code', Code: authorizationCode, redirect_uri: this.opts.redirectUri, client_id: this.opts.clientId },
      requestId,
    );
    if (tokenRes.status !== 200) this.fail(tokenRes, 'wymiana kodu na token');
    let token: unknown;
    try {
      token = (JSON.parse(tokenRes.body) as { access_token?: unknown }).access_token;
    } catch {
      token = undefined;
    }
    if (typeof token !== 'string') {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: brak tokenu w odpowiedzi', correlation_id: this.corr() }));
    }
    const payRequestId = requestIdFromKey(`pay|${pending.idempotencyKey}`);
    const payload = {
      requestHeader: this.header(payRequestId, { token }),
      ...this.transferBody(pending),
      tppTransactionId: providerRef,
    };
    const res = await this.post(`/${POLISH_API_VERSION}/payments/${POLISH_API_VERSION}/domestic`, payload, payRequestId, token);
    if (res.status !== 200) this.fail(res, 'inicjowanie przelewu krajowego');
    let j: { paymentId?: unknown; generalStatus?: unknown };
    try {
      j = JSON.parse(res.body) as typeof j;
    } catch {
      j = {};
    }
    if (typeof j.paymentId !== 'string' || typeof j.generalStatus !== 'string') {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: nieoczekiwana odpowiedz banku', correlation_id: this.corr() }));
    }
    return { providerRef: j.paymentId, status: mapPolishApiStatus(j.generalStatus) };
  }

  /** getPayment: POST z tokenem dostepu z SecretStore (po SCA). providerRef = paymentId. */
  async status(providerRef: string): Promise<PaymentStatusResult> {
    const token = await readSecret(this.deps.secrets, PA_ACCESS_TOKEN_SECRET);
    if (token === null) {
      throw new ConnectorApiError(createError({ code: 'UNAUTHENTICATED', message: 'bank-exec: brak tokenu dostepu PolishAPI w SecretStore', correlation_id: this.corr() }));
    }
    const requestId = requestIdFromKey(`status|${providerRef}`);
    const res = await this.post(
      `/${POLISH_API_VERSION}/payments/${POLISH_API_VERSION}/getPayment`,
      { requestHeader: this.header(requestId, { token }), paymentId: providerRef },
      requestId,
      token,
    );
    if (res.status !== 200) this.fail(res, 'status platnosci');
    let g: unknown;
    try {
      g = (JSON.parse(res.body) as { generalStatus?: unknown }).generalStatus;
    } catch {
      g = undefined;
    }
    if (typeof g !== 'string') {
      throw new ConnectorApiError(createError({ code: 'INTERNAL', message: 'bank-exec: nieoczekiwana odpowiedz statusu', correlation_id: this.corr() }));
    }
    return { providerRef, status: mapPolishApiStatus(g), providerStatus: g };
  }
}
