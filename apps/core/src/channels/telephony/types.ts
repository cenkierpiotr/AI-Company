// D-03 / ADR-0013: wspolne typy adapterow telefonii i SMS (SIP, SMS). Zero sieci w typach.
import type { ChannelAdapter } from '../adapter.js';

// Wstrzykiwany klient HTTP (testy bez sieci). Produkcyjny: createSafeHttpClient (allowlista hostow, brak redirectow).
export interface HttpRequest {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}
export interface HttpResponse {
  status: number;
  body: string;
}
export type HttpClient = (req: HttpRequest) => Promise<HttpResponse>;

// Rozwiazanie referencji odbiorcy (pii_vault) na numer/endpoint tuz przed wysylka, i odwrotnie dla wiadomosci przychodzacych.
export interface RecipientResolver {
  numberFor(recipientRef: string): Promise<string | null>;
  refForNumber(number: string): Promise<string | null>;
}

// Zdarzenia przychodzace znormalizowane przez route/adaptery.
export type CallEventType = 'ringing' | 'answered' | 'ended' | 'failed' | 'unknown';
export interface CallEvent {
  provider: string;
  callId: string;
  type: CallEventType;
  cause?: string;
}
export interface SmsStatusEvent {
  provider: string;
  messageId: string;
  state: 'queued' | 'delivered' | 'failed' | 'unknown';
  errorCode?: string;
}
export interface SmsReplyEvent {
  provider: string;
  from: string;
  body: string;
}

// Ujscie zdarzen (w produkcji: audyt/NATS/inbox; w testach: pamiec). Tresc SMS-a nie trafia do audytu.
export interface ChannelEventSink {
  call(e: CallEvent): Promise<void>;
  smsStatus(e: SmsStatusEvent): Promise<void>;
  smsReply(e: SmsReplyEvent & { recipientRef: string | null; optOut: boolean }): Promise<void>;
}

// Zapis wypisania do rejestru (channel_optouts); '*' = wszystkie kanaly.
export interface OptOutRecorder {
  record(channel: string, recipientRef: string, reasonCode: string): Promise<void>;
}

// Adapter telefonii dodatkowo umie sparsowac webhook dostawcy na zdarzenie.
export interface CallEventParser {
  parseCallEvent(payload: unknown): CallEvent | null;
}
export interface SmsCallbackParser {
  // Gdy ustawione, odbiorca callbacku odpowiada 200 z tym body (wymog Jasmin: 'ACK/Jasmin').
  readonly callbackAckBody?: string;
  // 'url-token': dostawca nie podpisuje callbacku, wiec uwierzytelnia token HMAC w query (?t=) z dlr-url zamiast naglowkow x-acos-*.
  readonly callbackAuth?: 'url-token';
  parseSmsCallback(payload: unknown): { status?: SmsStatusEvent; reply?: SmsReplyEvent } | null;
}

export type TelephonyAdapter = ChannelAdapter & { readonly provider: string };

// Tryb adaptera: 'fake' (domyslny, zero sieci) albo 'live' (HTTP przez wstrzykniety HttpClient, tylko po decyzji wlasciciela).
export type AdapterMode = 'fake' | 'live';
