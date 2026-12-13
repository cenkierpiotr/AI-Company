import { createHash } from 'node:crypto';
import type { HttpTransport } from '@acos/connector-sdk';

/** Znormalizowany status inicjowanej platnosci (niezalezny od dostawcy). */
export type PaymentInitStatus =
  | 'awaiting_authorization' // klient musi przejsc SCA pod authorizationUrl
  | 'pending' // przyjeta przez bank, w realizacji
  | 'executed'
  | 'rejected'
  | 'cancelled';

export type SupportedCurrency = 'PLN' | 'EUR';

/** Akceptacja czlowieka dla strefy krytycznej (platnosci). Bez niej konektor nie wysyla. */
export interface CriticalApproval {
  zone: 'critical';
  approvedBy: string;
}

export interface PaymentInitiationRequest {
  draftId: string;
  /** Wiaze wykonanie z decyzja (assertMode + decisionRef); wymagany format kodu technicznego. */
  decisionRef: string;
  approval: CriticalApproval;
  idempotencyKey: string;
  /** Rachunek obciazany (IBAN lub 26 cyfr NRB). */
  debtorIban: string;
  creditorIban: string;
  creditorName: string;
  amountMinor: bigint;
  currency: SupportedCurrency;
  title: string;
  /** EndToEndId, max 35 znakow. */
  endToEndId: string;
  /** Data realizacji YYYY-MM-DD; brak = natychmiast. */
  executionDate?: string;
  /** Wariant MPP (split payment). */
  splitPayment?: boolean;
}

export interface PaymentInitiationResult {
  providerRef: string;
  status: PaymentInitStatus;
  /** Adres SCA/redirect dla klienta; tylko gdy status awaiting_authorization. */
  authorizationUrl?: string;
  /** true, gdy ten sam klucz idempotencji zwrocil istniejaca inicjacje (brak drugiego przelewu). */
  reused: boolean;
}

export interface PaymentStatusResult {
  providerRef: string;
  status: PaymentInitStatus;
  /** Surowy status dostawcy (kod techniczny, np. ACSC). */
  providerStatus: string;
}

/** Port inicjowania platnosci PSD2 PIS. Realne wywolanie tylko przez Psd2PaymentConnector. */
export interface PaymentInitiationPort {
  initiate(req: PaymentInitiationRequest): Promise<PaymentInitiationResult>;
  /** Etap po SCA dla protokolow z kodem autoryzacji (PolishAPI). Berlin Group: zwraca status. */
  complete(providerRef: string, authorizationCode: string): Promise<PaymentInitiationResult>;
  status(providerRef: string): Promise<PaymentStatusResult>;
}

/** Podpis zadan (QSealC / JWS). Klucz i certyfikat tylko przez SecretStore po stronie implementacji. */
export interface RequestSigner {
  sign(input: { method: string; path: string; body: string }): Promise<Record<string, string>>;
}

/** Sekrety: tokeny nigdy w kodzie ani logach. Zgodne z SecretStore z @acos/crypto i lokalnym MapSecretStore. */
export interface PsdSecrets {
  get(name: string): Promise<Buffer | string | null>;
}

export async function readSecret(secrets: PsdSecrets | undefined, name: string): Promise<string | null> {
  if (!secrets) return null;
  try {
    const v = await secrets.get(name);
    if (v === null) return null;
    return typeof v === 'string' ? v : v.toString('utf8');
  } catch {
    return null;
  }
}

export interface PisDeps {
  transport: HttpTransport;
  secrets?: PsdSecrets;
  signer?: RequestSigner;
  correlationId?: () => string;
  /** Wstrzykiwane w testach (Retry-After). */
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  now?: () => Date;
}

/** Protokol dostawcy (Berlin Group / PolishAPI): czysta komunikacja HTTP, bez bramek. */
export interface PisProtocol {
  readonly kind: 'berlin-group' | 'polish-api';
  submit(req: PaymentInitiationRequest, requestId: string): Promise<{ providerRef: string; status: PaymentInitStatus; authorizationUrl?: string }>;
  complete(providerRef: string, authorizationCode: string, pending: PaymentInitiationRequest, requestId: string): Promise<{ providerRef: string; status: PaymentInitStatus }>;
  status(providerRef: string): Promise<PaymentStatusResult>;
}

/** Deterministyczny UUID (wersja 1, wariant RFC 4122) z klucza idempotencji: powtorka = to samo X-Request-ID. */
export function requestIdFromKey(idempotencyKey: string): string {
  const h = createHash('sha256').update(`req|${idempotencyKey}`).digest('hex');
  const variant = ((parseInt(h[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-1${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Kwota w groszach -> "123.45" (PLN/EUR, 2 miejsca). */
export function formatMinor(amountMinor: bigint): string {
  if (amountMinor <= 0n) throw new RangeError('kwota musi byc dodatnia');
  const s = amountMinor.toString().padStart(3, '0');
  return `${s.slice(0, -2)}.${s.slice(-2)}`;
}
