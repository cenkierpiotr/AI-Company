import {
  ConnectorApiError,
  mapHttpError,
  type Connector,
  type ConnectorMode,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
  type SecretStore,
} from '@acos/connector-sdk';
import {
  badResponse,
  checkMode,
  InFlight,
  InMemoryIdempotencyStore,
  parseJson,
  requireExecuteContext,
  validateDocument,
  type IdempotencyStore,
} from './common.js';
import type { ErpWritePort, PartnerInput, SalesDocumentInput, WriteContext, WriteResult } from './types.js';

/**
 * Comarch ERP Optima NIE ma publicznego, oficjalnego REST API (patrz docs/connectors/erp-extra.md).
 * Klient mowi z bramka REST firm trzecich (profil "WebArm": naglowki X-Api-Key i X-Optima-Firma, sciezki /api/...).
 * URL bramki jest konfiguracja klienta; inna bramka = inny profil (poza zakresem).
 */
export const OPTIMA_API_VERSION = 'gateway-rest-v1 (WebArm)';
export const OPTIMA_API_DOCS = 'https://webarm.pl/optima-api/encje/';
export const OPTIMA_API_KEY_SECRET = 'optima:api_key';

export interface OptimaOptions {
  /** Transport z baseUrl = adres bramki REST przed Optima. */
  transport: HttpTransport;
  secrets: SecretStore;
  /** Nazwa firmy w Optimie (naglowek X-Optima-Firma). */
  company: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  correlationId?: () => string;
  /** Trwaly magazyn kluczy idempotencji; domyslnie pamieciowy (tylko testy/jedna instancja). */
  idempotency?: IdempotencyStore;
  maxRateLimitRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const sleepDefault = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Konektor `out`: kontrahent i faktura sprzedazy w buforze (bufor=1) przez bramke REST do Optimy. */
export class OptimaConnector implements Connector, ErpWritePort {
  readonly name = 'erp-optima';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private seq = 0;
  private readonly inflight = new InFlight();
  private readonly store: IdempotencyStore;

  constructor(private readonly o: OptimaOptions) {
    this.mode = o.mode ?? 'draft';
    checkMode(this.mode, o.gates ?? {});
    this.store = o.idempotency ?? new InMemoryIdempotencyStore();
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `optima-${++this.seq}`;
  }

  /**
   * Bramka nie ma klucza idempotencji, wiec zapisy NIE sa powtarzane po 5xx/timeout (wynik niejednoznaczny:
   * dokument mogl powstac). Powtarzamy wylacznie 429 (zadanie odrzucone przed przetworzeniem).
   */
  private async send(method: 'GET' | 'POST' | 'PUT', path: string, body: unknown, cid: string, what: string, allow404 = false): Promise<HttpResponse> {
    const key = (await this.o.secrets.get(OPTIMA_API_KEY_SECRET)).toString('utf8').trim();
    const max = this.o.maxRateLimitRetries ?? 3;
    const sleep = this.o.sleep ?? sleepDefault;
    for (let attempt = 0; ; attempt++) {
      const res = await this.o.transport.request({
        method,
        path,
        headers: {
          'x-api-key': key,
          'x-optima-firma': this.o.company,
          accept: 'application/json',
          'user-agent': 'acos-erp-extra',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (res.status >= 200 && res.status < 300) return res;
      if (res.status === 404 && allow404) return res;
      const err = mapHttpError('Optima', res.status, res.headers, cid, what);
      if (res.status === 429 && attempt < max) {
        await sleep(err.retry_after_ms ?? 1000);
        continue;
      }
      throw new ConnectorApiError(err);
    }
  }

  async upsertPartner(input: PartnerInput, ctx?: WriteContext): Promise<WriteResult> {
    if (!input.code || !input.name) throw new Error('niepoprawny kontrahent: code i name sa wymagane');
    const dto = {
      kod: input.code,
      nazwa1: input.name,
      ...(input.taxId ? { nip: input.taxId.replace(/^[A-Za-z]{2}/, ''), nipKraj: input.countryCode ?? 'PL' } : {}),
      rodzaj: 0,
      ...(input.email ? { email: input.email } : {}),
      ...(input.street ? { ulica: input.street } : {}),
      ...(input.city ? { miasto: input.city } : {}),
      ...(input.zip ? { kodPocztowy: input.zip } : {}),
    };
    if (this.mode !== 'execute') return { status: 'draft', preview: { path: '/api/kontrahenci/', dto } };
    requireExecuteContext(this.mode, ctx);
    return this.inflight.run(`partner:${input.code}`, async () => {
      const cid = this.cid();
      const enc = encodeURIComponent(input.code);
      const got = await this.send('GET', `/api/kontrahenci/${enc}`, undefined, cid, 'kontrahent po kodzie', true);
      if (got.status === 404) {
        const res = await this.send('POST', '/api/kontrahenci/', dto, cid, 'utworzenie kontrahenta');
        return { status: 'created', externalId: this.readId(res, cid, 'kontrahent') } as WriteResult;
      }
      const existingId = this.readId(got, cid, 'kontrahent');
      // PUT czesciowy bez kodu (kod jest kluczem w sciezce).
      const { kod: _kod, ...patch } = dto;
      void _kod;
      await this.send('PUT', `/api/kontrahenci/${enc}`, patch, cid, 'aktualizacja kontrahenta');
      return { status: 'deduplicated', externalId: existingId } as WriteResult;
    });
  }

  private readId(res: HttpResponse, cid: string, what: string): string {
    const j = parseJson(res.body) as { id?: unknown } | null;
    if (!j || (typeof j.id !== 'number' && typeof j.id !== 'string')) throw badResponse('Optima', cid, what);
    return String(j.id);
  }

  createSalesOrder(): Promise<WriteResult> {
    return Promise.reject(
      new ConnectorApiError(mapHttpError('Optima', 404, {}, this.cid(), 'zamowienia sprzedazy (RO) nie sa obslugiwane przez ten klient')),
    );
  }

  async createSalesInvoiceDraft(input: SalesDocumentInput, ctx?: WriteContext): Promise<WriteResult> {
    validateDocument(input);
    const dto = {
      kontrahentKod: input.partnerCode,
      dataDok: input.date,
      dataSprzedazy: input.date,
      ...(input.dueDate ? { termin: input.dueDate } : {}),
      // numerObcy niesie klucz idempotencji (jedyny dokumentowany sposob powiazania z zewnetrznym zrodlem).
      numerObcy: input.idempotencyKey,
      // bufor=1: dokument w buforze, nie zatwierdzony; zatwierdza czlowiek w Optimie.
      bufor: 1,
      pozycje: input.lines.map((l) => ({
        towarKod: l.sku,
        ilosc: l.quantity,
        cenaNetto: Number(l.unitPriceNet),
        stawkaVat: l.vatRate ?? 23,
      })),
    };
    if (this.mode !== 'execute') return { status: 'draft', preview: { path: '/api/dokumenty/faktury-sprzedazy/', dto } };
    requireExecuteContext(this.mode, ctx);
    return this.inflight.run(`fs:${input.idempotencyKey}`, async () => {
      const prior = await this.store.get(input.idempotencyKey);
      if (prior) return { status: 'deduplicated', ...prior } as WriteResult;
      const cid = this.cid();
      const res = await this.send('POST', '/api/dokumenty/faktury-sprzedazy/', dto, cid, 'utworzenie faktury (bufor)');
      const j = parseJson(res.body) as { id?: unknown; numerPelny?: unknown } | null;
      if (!j || (typeof j.id !== 'number' && typeof j.id !== 'string')) throw badResponse('Optima', cid, 'faktura');
      const value = { externalId: String(j.id), ...(typeof j.numerPelny === 'string' ? { number: j.numerPelny } : {}) };
      await this.store.put(input.idempotencyKey, value);
      return { status: 'created', ...value } as WriteResult;
    });
  }
}
