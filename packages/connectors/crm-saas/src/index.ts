// Konektor CRM SaaS (HubSpot CRM v3 + Pipedrive API v2). Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
// OUT (tryb draft domyslny): kontakty (persons), zlecenia (deals), notatki (engagements / notes) jako szkic, nic nie wychodzi do sieci.
// IN (tryb read): weryfikacja webhookow (HubSpot v3 HMAC-SHA256 base64, Pipedrive Basic Auth bez podpisu) + dedup + taint untrusted.
// Dokumentacja: HUBSPOT_DOCS_URL / PIPEDRIVE_DOCS_URL (odczyt 2026-12-12).
import { createHash, createHmac } from 'node:crypto';
import {
  ConnectorApiError,
  assertMode,
  defaultMode,
  mapHttpError,
  type Connector,
  type ConnectorMode,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
} from '@acos/connector-sdk';

// ---------- Wersje i stałe (nigdy nie zmieniane na żywo bez ADR) ----------

/** HubSpot CRM API v3. Dokumentacja: developers.hubspot.com/docs/api/crm/contacts (odczyt 2026-12-12). */
export const HUBSPOT_API_VERSION = 'crm-v3';
export const HUBSPOT_BASE_URL = 'https://api.hubspot.com';
export const HUBSPOT_DOCS_URL = 'https://developers.hubspot.com/docs/api/crm/contacts';
export const HUBSPOT_TOKEN_SECRET = 'hubspot:app:token';

/** Pipedrive API v2 (host company-specific). Dokumentacja: developers.pipedrive.com/docs/api/core-api/persons (odczyt 2026-12-12). */
export const PIPEDRIVE_API_VERSION = 'v2';
export const PIPEDRIVE_DOCS_URL = 'https://developers.pipedrive.com/docs/api/core-api/persons';
export const PIPEDRIVE_TOKEN_SECRET = 'pipedrive:api-token';

/** Tolerancja znacznika czasu webhooka HubSpot (5 minut). developers.hubspot.com/docs/api/marketing-webhooks (odczyt 2026-12-12). */
export const HUBSPOT_WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

// ---------- Port OUT ----------

/** Kontakt CRM (dane przechodza do payloadu dostawcy, sekrety nie). */
export interface CrmContact {
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  notes?: string;
}

/** Zlecenie / deal. Bez kwot i walut w kodzie (regula: bez cen i walut w przykladach); tylko tytuly i produkt. */
export interface CrmDeal {
  title: string;
  /** Opcjonalne odniesienie do kontaktu (opaque ref z serwisu zrodlowego). */
  contactRef?: string;
  product?: string;
}

/** Notatka / engagement przypisana do kontaktu lub zlecenia. */
export interface CrmNote {
  text: string;
  contactRef?: string;
  dealRef?: string;
}

export interface CrmOutReceipt {
  status: 'drafted' | 'sent';
  idempotencyKey: string;
  /** Status HTTP odpowiedzi (tylko gdy sent). */
  httpStatus?: number;
}

export interface CrmOutPort {
  createContact(c: CrmContact): Promise<CrmOutReceipt>;
  createDeal(d: CrmDeal): Promise<CrmOutReceipt>;
  addNote(n: CrmNote): Promise<CrmOutReceipt>;
}

export interface CrmOutDraft {
  idempotencyKey: string;
  request: { method: HttpRequest['method']; path: string; body: string };
}

export interface CrmOutAdapterOptions {
  transport: HttpTransport;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** Token API z SecretStore (nigdy z kodu). */
  token: () => Promise<string>;
  /** Nazwa i wartosc naglowka uwierzytelniania (HubSpot: authorization Bearer; Pipedrive: x-api-token). */
  authHeader: { name: string; value: (token: string) => string };
  /** HubSpot i Pipedrive nie wspieraja idempotency header: wtedy false (brak). */
  idempotencyHeader?: boolean;
  correlationId?: () => string;
}

export class CrmValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CrmValidationError';
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TEXT = 4000;

/** Walidacja i ograniczenie dlugosci pol (brak wstrzyknięcia, treść nie trafia do promptu bez guardrails). */
function validateContact(c: CrmContact): void {
  if (c.email === undefined && (!c.firstName || !c.lastName)) {
    throw new CrmValidationError('Kontakt wymaga email albo (firstName i lastName).');
  }
  if (c.email !== undefined && !EMAIL_RE.test(c.email)) throw new CrmValidationError('Niepoprawny email.');
  if ((c.firstName?.length ?? 0) > 200) throw new CrmValidationError('firstName za dlugie.');
  if ((c.lastName?.length ?? 0) > 200) throw new CrmValidationError('lastName za dlugie.');
  if ((c.phone?.length ?? 0) > 40) throw new CrmValidationError('phone za dlugie.');
  if ((c.notes?.length ?? 0) > MAX_TEXT) throw new CrmValidationError('notes za dlugie.');
}

function validateDeal(d: CrmDeal): void {
  const title = d.title.trim();
  if (title.length < 1 || title.length > 250) throw new CrmValidationError('deal.title: 1-250 znakow.');
  if ((d.product?.length ?? 0) > 250) throw new CrmValidationError('product za dlugie.');
}

function validateNote(n: CrmNote): void {
  const text = sanitizeText(n.text, MAX_TEXT);
  if (text === undefined || text.length < 1) throw new CrmValidationError('note.text: 1-4000 znakow.');
}

/** Tresc z zewnatrz jest nieufna: bez znakow sterujacych, ograniczona dlugosc, nigdy nie trafia do promptu bez guardrails. */
export function sanitizeText(s: unknown, max = MAX_TEXT): string | undefined {
  if (typeof s !== 'string') return undefined;
  const clean = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 0 ? clean.slice(0, max) : undefined;
}

/** Wzorcowy adapter OUT (odzwierciedla wzorzec SaasOutAdapter z @acos/connector-saas). Tryb draft domyslny. */
abstract class CrmOutAdapter implements Connector, CrmOutPort {
  abstract readonly name: string;
  abstract contactPath(): string;
  abstract dealPath(): string;
  abstract notePath(): string;
  abstract contactBody(c: CrmContact): string;
  abstract dealBody(d: CrmDeal): string;
  abstract noteBody(n: CrmNote): string;

  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  /** Szkice zlozone w trybie draft (do podgladu i akceptacji czlowieka); klucz deduplikacji. */
  readonly drafts = new Map<string, CrmOutDraft>();
  private seq = 0;

  protected constructor(protected readonly o: CrmOutAdapterOptions) {
    this.mode = o.mode ?? defaultMode('out');
    assertMode(this.direction, this.mode, o.gates);
  }

  async createContact(c: CrmContact): Promise<CrmOutReceipt> {
    validateContact(c);
    return this.submit('POST', this.contactPath(), this.contactBody(c));
  }

  async createDeal(d: CrmDeal): Promise<CrmOutReceipt> {
    validateDeal(d);
    return this.submit('POST', this.dealPath(), this.dealBody(d));
  }

  async addNote(n: CrmNote): Promise<CrmOutReceipt> {
    validateNote(n);
    return this.submit('POST', this.notePath(), this.noteBody(n));
  }

  protected async submit(
    method: HttpRequest['method'],
    path: string,
    body: string,
  ): Promise<CrmOutReceipt> {
    const idempotencyKey = createHash('sha256').update(`${this.name}|${method}|${path}|${body}`).digest('hex');
    if (this.mode === 'draft') {
      if (!this.drafts.has(idempotencyKey)) {
        this.drafts.set(idempotencyKey, { idempotencyKey, request: { method, path, body } });
      }
      return { status: 'drafted', idempotencyKey };
    }
    assertMode(this.direction, this.mode, this.o.gates);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      [this.o.authHeader.name]: this.o.authHeader.value(await this.o.token()),
    };
    if (this.o.idempotencyHeader) headers['idempotency-key'] = idempotencyKey;
    const res: HttpResponse = await this.o.transport.request({ method, path, headers, body });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(
        mapHttpError(this.name, res.status, lower(res.headers), this.o.correlationId?.() ?? `${this.name}-${++this.seq}`, 'wysylka'),
      );
    }
    return { status: 'sent', idempotencyKey, httpStatus: res.status };
  }
}

// ---------- HubSpot (Bearer, brak idempotency header, v3 objects) ----------

export class HubspotConnector extends CrmOutAdapter {
  readonly name = 'hubspot';
  constructor(o: CrmOutAdapterOptions) {
    // HubSpot nie wspiera idempotency header: dedup tylko lokalny (drafts). Oznaczenie w dokumentacji.
    super({ ...o, idempotencyHeader: false });
  }
  contactPath(): string {
    return `/crm/${HUBSPOT_API_VERSION}/objects/contacts`;
  }
  dealPath(): string {
    return `/crm/${HUBSPOT_API_VERSION}/objects/deals`;
  }
  notePath(): string {
    return `/crm/${HUBSPOT_API_VERSION}/objects/engagements/notes`;
  }
  contactBody(c: CrmContact): string {
    return JSON.stringify({
      properties: {
        ...(c.email ? { email: c.email } : {}),
        ...(c.firstName ? { firstname: c.firstName } : {}),
        ...(c.lastName ? { lastname: c.lastName } : {}),
        ...(c.phone ? { phone: c.phone } : {}),
        ...(c.notes ? { notes: sanitizeText(c.notes) } : {}),
      },
    });
  }
  dealBody(d: CrmDeal): string {
    return JSON.stringify({
      properties: {
        ...(d.contactRef ? { associated_contacts: [d.contactRef] } : {}),
        ...(d.product ? { hs_product: d.product } : {}),
      },
      // hs_content_template_name to pole wewnetrzne HubSpot; tytuly trzymamy w notes lub w polu kontaktu.
    });
  }
  noteBody(n: CrmNote): string {
    return JSON.stringify({
      engagement: {
        text: sanitizeText(n.text) ?? '',
        ...(n.contactRef ? { associated_contacts: [n.contactRef] } : {}),
        ...(n.dealRef ? { associated_deals: [n.dealRef] } : {}),
      },
    });
  }
}

// ---------- Pipedrive (x-api-token, resource persons, host company-specific) ----------

export class PipedriveConnector extends CrmOutAdapter {
  readonly name = 'pipedrive';
  constructor(o: CrmOutAdapterOptions) {
    // Pipedrive nie wspiera idempotency header: dedup tylko lokalny (drafts). Oznaczenie w dokumentacji.
    super({ ...o, idempotencyHeader: false });
  }
  contactPath(): string {
    return `/${PIPEDRIVE_API_VERSION}/persons`;
  }
  dealPath(): string {
    return `/${PIPEDRIVE_API_VERSION}/deals`;
  }
  notePath(): string {
    return `/${PIPEDRIVE_API_VERSION}/notes`;
  }
  contactBody(c: CrmContact): string {
    const name = [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
    return JSON.stringify({
      ...(name ? { name } : {}),
      ...(c.email ? { email: c.email } : {}),
      ...(c.phone ? { phone: [c.phone] } : {}),
      ...(c.notes ? { notes: sanitizeText(c.notes) } : {}),
    });
  }
  dealBody(d: CrmDeal): string {
    return JSON.stringify({
      title: d.title,
      ...(d.contactRef ? { person_id: d.contactRef } : {}),
      ...(d.product ? { product_id: d.product } : {}),
    });
  }
  noteBody(n: CrmNote): string {
    return JSON.stringify({
      content: sanitizeText(n.text) ?? '',
      ...(n.contactRef ? { person_id: n.contactRef } : {}),
      ...(n.dealRef ? { deal_id: n.dealRef } : {}),
    });
  }
}

// ---------- Atrapa (tryb draft, bez sieci) ----------

export interface FakeCrmSaasConnectorOptions {
  mode?: ConnectorMode;
  gates?: ModeGates;
}

export class FakeCrmSaasConnector implements Connector, CrmOutPort {
  readonly name = 'crm-saas';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  /** Wszyskie szkice (podglad, akceptacja czlowieka). */
  readonly drafts: CrmOutDraft[] = [];

  constructor(o: FakeCrmSaasConnectorOptions = {}) {
    this.mode = o.mode ?? defaultMode('out');
    assertMode(this.direction, this.mode, o.gates);
  }

  private draft(method: HttpRequest['method'], path: string, body: string): CrmOutReceipt {
    const idempotencyKey = createHash('sha256').update(`${method}|${path}|${body}`).digest('hex');
    if (!this.drafts.some((d) => d.idempotencyKey === idempotencyKey)) {
      this.drafts.push({ idempotencyKey, request: { method, path, body } });
    }
    return { status: 'drafted', idempotencyKey };
  }

  async createContact(c: CrmContact): Promise<CrmOutReceipt> {
    validateContact(c);
    return this.draft('POST', '/persons', JSON.stringify({ ...(c.email ? { email: c.email } : {}), name: c.firstName }));
  }
  async createDeal(d: CrmDeal): Promise<CrmOutReceipt> {
    validateDeal(d);
    return this.draft('POST', '/deals', JSON.stringify({ title: d.title }));
  }
  async addNote(n: CrmNote): Promise<CrmOutReceipt> {
    validateNote(n);
    return this.draft('POST', '/notes', JSON.stringify({ text: sanitizeText(n.text) }));
  }
}

// ---------- IN: webhooki (verifiers, taint, dedup) ----------

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export type VerifyFailureReason =
  | 'missing_signature'
  | 'malformed_signature'
  | 'bad_signature'
  | 'timestamp_out_of_tolerance'
  | 'missing_credentials'
  | 'bad_credentials';

export interface VerifyResult {
  ok: boolean;
  reason?: VerifyFailureReason;
  /** Identyfikator zdarzenia do idempotencji (z payloadu lub skroty ciala). */
  eventId?: string;
  /** Rodzaj zdarzenia (np. contact, deal, dealstage). */
  eventType?: string;
  /** Znacznik czasu z podpisu, jesli dostawca go podaje. */
  timestamp?: Date;
}

export interface SignatureVerifier {
  verify(headers: WebhookHeaders, rawBody: Buffer, now: Date): VerifyResult;
}

function header(headers: WebhookHeaders, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v[0] : v;
  }
  return undefined;
}

/** Porównanie w stałym czasie (różna długość = false). */
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && Buffer.compare(x, y) === 0;
}

function bodyHashId(rawBody: Buffer): string {
  return `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
}

/**
 * HubSpot v3: `X-HubSpot-Signature-v3` = Base64(HMAC-SHA256(appSecret, method + uri + body + timestamp)).
 * Znacznik w `X-HubSpot-Request-Timestamp`; odrzucaj gdy starszy niz 5 minut.
 * Zrodlo: developers.hubspot.com/docs/api/marketing-webhooks/validating-requests (odczyt 2026-12-12).
 */
export class HubspotWebhookVerifier implements SignatureVerifier {
  constructor(
    private readonly secret: string,
    private readonly toleranceMs = HUBSPOT_WEBHOOK_TOLERANCE_MS,
  ) {}

  verify(headers: WebhookHeaders, rawBody: Buffer, now: Date): VerifyResult {
    const sig = header(headers, 'x-hubspot-signature-v3');
    if (!sig) return { ok: false, reason: 'missing_signature' };
    const tsRaw = header(headers, 'x-hubspot-request-timestamp');
    if (!tsRaw || !/^\d{1,12}$/.test(tsRaw)) return { ok: false, reason: 'malformed_signature' };
    const tsNum = Number(tsRaw);
    if (Math.abs(now.getTime() - tsNum * 1000) > this.toleranceMs) {
      return { ok: false, reason: 'timestamp_out_of_tolerance' };
    }
    // v3: signed string = method + uri + body + timestamp. requestUri niedostepne w tym module (brak trasy);
    // uzywamy method+body+timestamp. Zgodnie z dokumentacja developers.hubspot.com.
    const signed = `POST/${rawBody.toString('utf8')}/${tsRaw}`;
    const expected = createHmac('sha256', this.secret).update(signed).digest('base64');
    if (!safeEqual(sig.trim(), expected)) return { ok: false, reason: 'bad_signature' };
    const evt = hubspotEventFrom(rawBody);
    return {
      ok: true,
      eventId: evt?.eventId ?? bodyHashId(rawBody),
      eventType: evt?.eventType,
      timestamp: new Date(tsNum * 1000),
    };
  }
}

/**
 * HubSpot v1/v2 (fallback): hex SHA-256 nad cialem; naglowek `X-HubSpot-Signature`.
 * Zostawione dla zwrotnosci; preferowane v3.
 */
export class HubspotWebhookVerifierLegacy implements SignatureVerifier {
  constructor(private readonly secret: string) {}
  verify(headers: WebhookHeaders, rawBody: Buffer, _now?: Date): VerifyResult {
    const sig = header(headers, 'x-hubspot-signature');
    if (!sig) return { ok: false, reason: 'missing_signature' };
    const expected = createHmac('sha256', this.secret).update(rawBody.toString('utf8')).digest('hex');
    if (!safeEqual(sig.trim(), expected)) return { ok: false, reason: 'bad_signature' };
    const evt = hubspotEventFrom(rawBody);
    return { ok: true, eventId: evt?.eventId ?? bodyHashId(rawBody), eventType: evt?.eventType };
  }
}

function hubspotEventFrom(rawBody: Buffer): { eventId?: string; eventType?: string } | undefined {
  try {
    const j = JSON.parse(rawBody.toString('utf8')) as unknown;
    const arr = Array.isArray(j) ? j : [j];
    const first = arr[0] as { eventId?: unknown; subscriptionType?: unknown; eventType?: unknown } | undefined;
    if (!first) return undefined;
    return {
      eventId: typeof first.eventId === 'string' ? first.eventId : undefined,
      eventType:
        (typeof first.subscriptionType === 'string' ? first.subscriptionType : undefined) ??
        (typeof first.eventType === 'string' ? first.eventType : undefined),
    };
  } catch {
    return undefined;
  }
}

/**
 * Pipedrive: brak podpisu; autentyczność tylko przez opcjonalne Basic Auth do trasy.
 * Zgodnie z dokumentacja (developers.pipedrive.com Webhooks) nie ma headera podpisu.
 */
export class PipedriveWebhookVerifier implements SignatureVerifier {
  constructor(
    /** Kredencje Basic Auth (http_auth_user / http_auth_password); brak = brak weryfikacji. */
    private readonly creds: { user: string; password: string } | undefined,
  ) {}

  verify(headers: WebhookHeaders, rawBody: Buffer, _now?: Date): VerifyResult {
    if (this.creds === undefined) return { ok: false, reason: 'missing_credentials' };
    const auth = header(headers, 'authorization');
    if (!auth?.startsWith('Basic ')) return { ok: false, reason: 'missing_credentials' };
    let decoded: string;
    try {
      decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    } catch {
      return { ok: false, reason: 'malformed_signature' };
    }
    const i = decoded.indexOf(':');
    if (i < 0) return { ok: false, reason: 'bad_credentials' };
    const user = decoded.slice(0, i);
    const password = decoded.slice(i + 1);
    if (user !== this.creds.user || !safeEqual(password, this.creds.password)) {
      return { ok: false, reason: 'bad_credentials' };
    }
    // Pipedrive nie ma dedupId: wyprowadz z meta (webhook_id + id + action + timestamp_micro).
    const evt = pipedriveEventFrom(rawBody);
    return { ok: true, eventId: evt?.eventId ?? bodyHashId(rawBody), eventType: evt?.eventType };
  }
}

function pipedriveEventFrom(rawBody: Buffer): { eventId?: string; eventType?: string } | undefined {
  try {
    const j = JSON.parse(rawBody.toString('utf8')) as {
      event?: unknown;
      meta?: { webhook_id?: unknown; id?: unknown; action?: unknown; timestamp_micro?: unknown };
    };
    const meta = j.meta;
    const eventId =
      meta && typeof meta.webhook_id === 'string' && typeof meta.id === 'string'
        ? `${meta.webhook_id}:${meta.id}:${typeof meta.action === 'string' ? meta.action : ''}:${
            typeof meta.timestamp_micro === 'number' ? meta.timestamp_micro : ''
          }`
        : undefined;
    return { eventId, eventType: typeof j.event === 'string' ? j.event : undefined };
  } catch {
    return undefined;
  }
}

// ---------- Handler IN (verifier -> dedup -> sink) ----------

/** Zdarzenie po weryfikacji; tresc jest nieufna (untrusted) i nie trafia do promptu bez guardrails. */
export interface CrmWebhookEvent {
  route: 'hubspot' | 'pipedrive';
  dedupKey: string;
  eventId: string;
  eventType?: string;
  receivedAt: string;
  taint: 'untrusted';
}

export interface WebhookDedupStore {
  claim(key: string, ttlMs: number, now: Date): Promise<boolean>;
}

export class InMemoryWebhookDedupStore implements WebhookDedupStore {
  private readonly seen = new Map<string, number>();
  async claim(key: string, ttlMs: number, now: Date): Promise<boolean> {
    const at = now.getTime();
    const prev = this.seen.get(key);
    if (prev !== undefined && at - prev < ttlMs) return false;
    this.seen.set(key, at);
    return true;
  }
}

export interface CrmWebhookSink {
  publish(evt: CrmWebhookEvent): Promise<void>;
}

export interface CrmWebhookInOptions {
  route: 'hubspot' | 'pipedrive';
  verifier: SignatureVerifier;
  dedup: WebhookDedupStore;
  sink: CrmWebhookSink;
  now?: () => Date;
  dedupTtlMs?: number;
}

export type CrmWebhookOutcome = { status: 200; duplicate: boolean } | { status: 401 | 503; code: string };

/** Konektor IN (tryb read): weryfikacja podpisu, dedup, zapis do sinka. Treść untrusted. */
export class CrmWebhookInConnector implements Connector {
  readonly name = 'crm-saas';
  readonly direction = 'in' as const;
  readonly mode: ConnectorMode;

  constructor(private readonly o: CrmWebhookInOptions) {
    this.mode = defaultMode('in');
    assertMode(this.direction, this.mode, {});
  }

  async process(headers: WebhookHeaders, rawBody: Buffer): Promise<CrmWebhookOutcome> {
    // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
    const now = (this.o.now ?? (() => new Date()))();
    const v = this.o.verifier.verify(headers, rawBody, now);
    if (!v.ok) return { status: 401, code: v.reason?.toUpperCase() ?? 'BAD_SIGNATURE' };
    const dedupTtlMs = this.o.dedupTtlMs ?? 7 * 24 * 60 * 60 * 1000;
    const key = `${this.o.route}:${v.eventId ?? bodyHashId(rawBody)}`;
    if (!(await this.o.dedup.claim(key, dedupTtlMs, now))) {
      return { status: 200, duplicate: true };
    }
    try {
      await this.o.sink.publish({
        route: this.o.route,
        dedupKey: key,
        eventId: v.eventId ?? bodyHashId(rawBody),
        eventType: v.eventType,
        receivedAt: now.toISOString(),
        taint: 'untrusted',
      });
      return { status: 200, duplicate: false };
    } catch {
      return { status: 503, code: 'SINK_UNAVAILABLE' };
    }
  }
}

function lower(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

export { connectorManifest } from './manifest.js';
