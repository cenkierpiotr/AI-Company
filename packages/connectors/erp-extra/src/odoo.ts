import {
  ConnectorApiError,
  mapHttpError,
  withRetry,
  type Connector,
  type ConnectorMode,
  type HttpTransport,
  type ModeGates,
  type SecretStore,
} from '@acos/connector-sdk';
import { badResponse, checkMode, InFlight, parseJson, requireExecuteContext, validateDocument } from './common.js';
import type { ErpWritePort, PartnerInput, SalesDocumentInput, WriteContext, WriteResult } from './types.js';

/** Odoo External JSON-2 API (nowe w 19.0; /jsonrpc i XML-RPC wycofywane). Dokumentacja: https://www.odoo.com/documentation/19.0/developer/reference/external_json2_api.html */
export const ODOO_API_VERSION = '19.0 (/json/2)';
export const ODOO_API_DOCS = 'https://www.odoo.com/documentation/19.0/developer/reference/external_api.html';
export const ODOO_API_KEY_SECRET = 'odoo:api_key';

export interface OdooOptions {
  /** Transport z baseUrl = origin instancji Odoo. */
  transport: HttpTransport;
  secrets: SecretStore;
  database: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  correlationId?: () => string;
  retry?: { maxAttempts: number; baseMs: number; sleep?: (ms: number) => Promise<void> };
}

type Json = Record<string, unknown>;

/** Konektor `out`: zapis do Odoo (kontrahent, zamowienie sprzedazy, faktura w stanie roboczym). */
export class OdooConnector implements Connector, ErpWritePort {
  readonly name = 'erp-odoo';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private seq = 0;
  private readonly inflight = new InFlight();

  constructor(private readonly o: OdooOptions) {
    this.mode = o.mode ?? 'draft';
    checkMode(this.mode, o.gates ?? {});
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `odoo-${++this.seq}`;
  }

  private async call(model: string, method: string, body: Json, cid: string): Promise<unknown> {
    const key = (await this.o.secrets.get(ODOO_API_KEY_SECRET)).toString('utf8').trim();
    const res = await this.o.transport.request({
      method: 'POST',
      path: `/json/2/${model}/${method}`,
      headers: {
        authorization: `bearer ${key}`,
        'x-odoo-database': this.o.database,
        'content-type': 'application/json; charset=utf-8',
        accept: 'application/json',
        'user-agent': 'acos-erp-extra',
      },
      body: JSON.stringify(body),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('Odoo', res.status, res.headers, cid, `${model}.${method}`));
    }
    const json = parseJson(res.body);
    if (json === null) throw badResponse('Odoo', cid, `${model}.${method}`);
    return json;
  }

  private async searchIds(model: string, domain: unknown[], cid: string): Promise<number[]> {
    const r = await this.call(model, 'search', { domain, limit: 1 }, cid);
    if (!Array.isArray(r) || !r.every((x) => typeof x === 'number')) throw badResponse('Odoo', cid, `${model}.search`);
    return r as number[];
  }

  private async createOne(model: string, vals: Json, cid: string): Promise<number> {
    const r = await this.call(model, 'create', { vals_list: [vals] }, cid);
    const id = Array.isArray(r) ? r[0] : undefined;
    if (typeof id !== 'number') throw badResponse('Odoo', cid, `${model}.create`);
    return id;
  }

  private retrying<T>(fn: () => Promise<T>): Promise<T> {
    // Cale przeplywy to "szukaj po kluczu, potem utworz": powtorzenie jest bezpieczne.
    return withRetry(fn, { ...(this.o.retry ?? { maxAttempts: 3, baseMs: 200 }), idempotent: true });
  }

  private partnerVals(p: PartnerInput): Json {
    return {
      name: p.name,
      ref: p.code,
      ...(p.taxId ? { vat: `${p.countryCode ?? 'PL'}${p.taxId.replace(/^[A-Za-z]{2}/, '')}` } : {}),
      ...(p.email ? { email: p.email } : {}),
      ...(p.street ? { street: p.street } : {}),
      ...(p.city ? { city: p.city } : {}),
      ...(p.zip ? { zip: p.zip } : {}),
      is_company: true,
    };
  }

  async upsertPartner(input: PartnerInput, ctx?: WriteContext): Promise<WriteResult> {
    if (!input.code || !input.name) throw new Error('niepoprawny kontrahent: code i name sa wymagane');
    const vals = this.partnerVals(input);
    if (this.mode !== 'execute') return { status: 'draft', preview: { model: 'res.partner', vals } };
    requireExecuteContext(this.mode, ctx);
    return this.inflight.run(`partner:${input.code}`, () =>
      this.retrying(async () => {
        const cid = this.cid();
        const found = await this.searchIds('res.partner', [['ref', '=', input.code]], cid);
        if (found[0] !== undefined) {
          await this.call('res.partner', 'write', { ids: [found[0]], vals }, cid);
          return { status: 'deduplicated', externalId: String(found[0]) } as WriteResult;
        }
        return { status: 'created', externalId: String(await this.createOne('res.partner', vals, cid)) } as WriteResult;
      }),
    );
  }

  private async resolveRefs(d: SalesDocumentInput, cid: string): Promise<{ partnerId: number; products: Map<string, number> }> {
    const partner = await this.searchIds('res.partner', [['ref', '=', d.partnerCode]], cid);
    if (partner[0] === undefined) {
      throw new ConnectorApiError(mapHttpError('Odoo', 404, {}, cid, 'kontrahent nie istnieje w ERP (najpierw upsertPartner)'));
    }
    const skus = [...new Set(d.lines.map((l) => l.sku))];
    const r = await this.call('product.product', 'search_read', { domain: [['default_code', 'in', skus]], fields: ['id', 'default_code'] }, cid);
    if (!Array.isArray(r)) throw badResponse('Odoo', cid, 'product.product.search_read');
    const products = new Map<string, number>();
    for (const row of r as Json[]) {
      if (typeof row.id === 'number' && typeof row.default_code === 'string') products.set(row.default_code, row.id);
    }
    const missing = skus.filter((s) => !products.has(s));
    if (missing.length > 0) {
      throw new ConnectorApiError(mapHttpError('Odoo', 422, {}, cid, `nieznane SKU w ERP: ${missing.join(',')}`));
    }
    return { partnerId: partner[0], products };
  }

  private lines(d: SalesDocumentInput, products: Map<string, number>, qtyField: string): unknown[] {
    return d.lines.map((l) => [
      0,
      0,
      {
        product_id: products.get(l.sku),
        name: l.description ?? l.sku,
        [qtyField]: l.quantity,
        price_unit: Number(l.unitPriceNet),
      },
    ]);
  }

  private async createDoc(
    kind: 'order' | 'invoice',
    d: SalesDocumentInput,
    ctx: WriteContext | undefined,
  ): Promise<WriteResult> {
    validateDocument(d);
    const model = kind === 'order' ? 'sale.order' : 'account.move';
    const keyField = kind === 'order' ? 'client_order_ref' : 'ref';
    const previewVals = {
      [keyField]: d.idempotencyKey,
      ...(kind === 'invoice' ? { move_type: 'out_invoice' } : {}),
      lines: d.lines,
    };
    if (this.mode !== 'execute') return { status: 'draft', preview: { model, vals: previewVals } };
    requireExecuteContext(this.mode, ctx);
    return this.inflight.run(`${model}:${d.idempotencyKey}`, () =>
      this.retrying(async () => {
        const cid = this.cid();
        const domain: unknown[] = [[keyField, '=', d.idempotencyKey]];
        if (kind === 'invoice') domain.push(['move_type', '=', 'out_invoice']);
        const existing = await this.searchIds(model, domain, cid);
        if (existing[0] !== undefined) return { status: 'deduplicated', externalId: String(existing[0]) } as WriteResult;
        const { partnerId, products } = await this.resolveRefs(d, cid);
        const vals: Json =
          kind === 'order'
            ? {
                partner_id: partnerId,
                client_order_ref: d.idempotencyKey,
                date_order: `${d.date} 00:00:00`,
                order_line: this.lines(d, products, 'product_uom_qty'),
              }
            : {
                move_type: 'out_invoice',
                partner_id: partnerId,
                ref: d.idempotencyKey,
                invoice_date: d.date,
                ...(d.dueDate ? { invoice_date_due: d.dueDate } : {}),
                // Bez action_post: dokument zostaje w stanie roboczym (draft) do akceptacji czlowieka.
                invoice_line_ids: this.lines(d, products, 'quantity'),
              };
        return { status: 'created', externalId: String(await this.createOne(model, vals, cid)) } as WriteResult;
      }),
    );
  }

  createSalesOrder(input: SalesDocumentInput, ctx?: WriteContext): Promise<WriteResult> {
    return this.createDoc('order', input, ctx);
  }

  createSalesInvoiceDraft(input: SalesDocumentInput, ctx?: WriteContext): Promise<WriteResult> {
    return this.createDoc('invoice', input, ctx);
  }
}
