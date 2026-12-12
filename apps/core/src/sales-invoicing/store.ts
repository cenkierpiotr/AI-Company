import type { Queryable } from '../safety/counter-store.js';
import type { Dispatch, Invoice, InvoiceKind, InvoiceLine, ReceivableLink } from './types.js';

export interface SalesInvoicingStore {
  /** Idempotentnie po idempotencyKey; dla faktury z orderRef: jedna aktywna faktura na zamowienie (zwraca istniejaca). */
  insertInvoice(inv: Invoice): Promise<{ invoice: Invoice; created: boolean }>;
  getInvoice(id: string): Promise<Invoice | undefined>;
  /** Przejscie draft -> approved (numer, zatwierdzajacy). undefined gdy faktura nie jest szkicem. */
  approveInvoice(id: string, number: string, by: string, atIso: string): Promise<Invoice | undefined>;
  /** Przejscie draft -> cancelled. undefined gdy nie szkic. */
  cancelInvoice(id: string): Promise<Invoice | undefined>;
  /** Kolejny numer w roku dla rodzaju dokumentu (1, 2, 3...). */
  nextNumber(kind: InvoiceKind, year: number): Promise<number>;
  listCorrections(originalId: string): Promise<Invoice[]>;
  insertDispatch(d: Dispatch): Promise<{ dispatch: Dispatch; created: boolean }>;
  getDispatch(invoiceId: string): Promise<Dispatch | undefined>;
  insertReceivableLink(l: ReceivableLink): Promise<{ link: ReceivableLink; created: boolean }>;
  getReceivableLink(invoiceId: string): Promise<ReceivableLink | undefined>;
}

export class InMemorySalesInvoicingStore implements SalesInvoicingStore {
  readonly invoices = new Map<string, Invoice>();
  readonly dispatches = new Map<string, Dispatch>();
  readonly links = new Map<string, ReceivableLink>();
  private readonly counters = new Map<string, number>();

  async insertInvoice(inv: Invoice): Promise<{ invoice: Invoice; created: boolean }> {
    const all = [...this.invoices.values()];
    const dupKey = all.find((x) => x.idempotencyKey === inv.idempotencyKey);
    if (dupKey) return { invoice: dupKey, created: false };
    if (inv.kind === 'invoice' && inv.orderRef !== null) {
      const dupOrder = all.find((x) => x.kind === 'invoice' && x.orderRef === inv.orderRef && x.status !== 'cancelled');
      if (dupOrder) return { invoice: dupOrder, created: false };
    }
    this.invoices.set(inv.id, inv);
    return { invoice: inv, created: true };
  }
  async getInvoice(id: string): Promise<Invoice | undefined> {
    return this.invoices.get(id);
  }
  async approveInvoice(id: string, number: string, by: string, atIso: string): Promise<Invoice | undefined> {
    const cur = this.invoices.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: Invoice = { ...cur, status: 'approved', number, approvedBy: by, approvedAt: atIso };
    this.invoices.set(id, next);
    return next;
  }
  async cancelInvoice(id: string): Promise<Invoice | undefined> {
    const cur = this.invoices.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: Invoice = { ...cur, status: 'cancelled' };
    this.invoices.set(id, next);
    return next;
  }
  async nextNumber(kind: InvoiceKind, year: number): Promise<number> {
    const k = `${kind}:${year}`;
    const n = (this.counters.get(k) ?? 0) + 1;
    this.counters.set(k, n);
    return n;
  }
  async listCorrections(originalId: string): Promise<Invoice[]> {
    return [...this.invoices.values()].filter((x) => x.correctsId === originalId);
  }
  async insertDispatch(d: Dispatch): Promise<{ dispatch: Dispatch; created: boolean }> {
    const dup = this.dispatches.get(d.invoiceId);
    if (dup) return { dispatch: dup, created: false };
    this.dispatches.set(d.invoiceId, d);
    return { dispatch: d, created: true };
  }
  async getDispatch(invoiceId: string): Promise<Dispatch | undefined> {
    return this.dispatches.get(invoiceId);
  }
  async insertReceivableLink(l: ReceivableLink): Promise<{ link: ReceivableLink; created: boolean }> {
    const dup = this.links.get(l.invoiceId);
    if (dup) return { link: dup, created: false };
    this.links.set(l.invoiceId, l);
    return { link: l, created: true };
  }
  async getReceivableLink(invoiceId: string): Promise<ReceivableLink | undefined> {
    return this.links.get(invoiceId);
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const toLine = (r: Record<string, unknown>): InvoiceLine => ({
  description: String(r['description']),
  quantity: Number(r['quantity']),
  unitNetMinor: Number(r['unit_net_minor']),
  vatPercent: Number(r['vat_percent']),
});

const toInvoice = (r: Record<string, unknown>, lines: InvoiceLine[]): Invoice => ({
  id: String(r['id']),
  kind: String(r['kind']) as InvoiceKind,
  number: strOrNull(r['number']),
  buyerRef: String(r['buyer_ref']),
  dealRef: strOrNull(r['deal_ref']),
  orderRef: strOrNull(r['order_ref']),
  correctsId: strOrNull(r['corrects_id']),
  status: String(r['status']) as Invoice['status'],
  idempotencyKey: String(r['idempotency_key']),
  lines,
  netMinor: Number(r['net_minor']),
  vatMinor: Number(r['vat_minor']),
  grossMinor: Number(r['gross_minor']),
  deltaMinor: numOrNull(r['delta_minor']),
  issueDate: dateOnly(r['issue_date']),
  dueDate: dateOnly(r['due_date']),
  createdBy: String(r['created_by']),
  approvedBy: strOrNull(r['approved_by']),
  approvedAt: isoOrNull(r['approved_at']),
  createdAt: iso(r['created_at']),
});

const toDispatch = (r: Record<string, unknown>): Dispatch => ({
  invoiceId: String(r['invoice_id']),
  mode: String(r['mode']) as Dispatch['mode'],
  status: String(r['status']) as Dispatch['status'],
  ksefRef: strOrNull(r['ksef_ref']),
  payloadSha256: String(r['payload_sha256']),
  dispatchedBy: String(r['dispatched_by']),
  createdAt: iso(r['created_at']),
});

export class PgSalesInvoicingStore implements SalesInvoicingStore {
  constructor(private readonly db: Queryable) {}

  private async lines(id: string): Promise<InvoiceLine[]> {
    return (await this.db.query('SELECT * FROM sales_invoice_lines WHERE invoice_id = $1 ORDER BY line_no', [id])).rows.map(toLine);
  }
  private async hydrate(r: Record<string, unknown> | undefined): Promise<Invoice | undefined> {
    return r ? toInvoice(r, await this.lines(String(r['id']))) : undefined;
  }

  async insertInvoice(inv: Invoice): Promise<{ invoice: Invoice; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO sales_invoices (id, kind, buyer_ref, deal_ref, order_ref, corrects_id, status, idempotency_key, net_minor, vat_minor, gross_minor, delta_minor, issue_date, due_date, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) ON CONFLICT DO NOTHING RETURNING *`,
      [inv.id, inv.kind, inv.buyerRef, inv.dealRef, inv.orderRef, inv.correctsId, inv.status, inv.idempotencyKey, inv.netMinor, inv.vatMinor, inv.grossMinor, inv.deltaMinor, inv.issueDate, inv.dueDate, inv.createdBy, inv.createdAt],
    );
    if (ins.rows[0]) {
      let no = 1;
      for (const l of inv.lines) {
        await this.db.query('INSERT INTO sales_invoice_lines (invoice_id, line_no, description, quantity, unit_net_minor, vat_percent) VALUES ($1, $2, $3, $4, $5, $6)', [inv.id, no, l.description, l.quantity, l.unitNetMinor, l.vatPercent]);
        no += 1;
      }
      return { invoice: inv, created: true };
    }
    const byKey = (await this.db.query('SELECT * FROM sales_invoices WHERE idempotency_key = $1', [inv.idempotencyKey])).rows[0];
    const ex =
      byKey ?? (inv.orderRef === null ? undefined : (await this.db.query("SELECT * FROM sales_invoices WHERE kind = 'invoice' AND order_ref = $1 AND status <> 'cancelled'", [inv.orderRef])).rows[0]);
    const hydrated = await this.hydrate(ex);
    return { invoice: hydrated ?? inv, created: false };
  }
  async getInvoice(id: string): Promise<Invoice | undefined> {
    return this.hydrate((await this.db.query('SELECT * FROM sales_invoices WHERE id = $1', [id])).rows[0]);
  }
  async approveInvoice(id: string, number: string, by: string, atIso: string): Promise<Invoice | undefined> {
    const r = (
      await this.db.query("UPDATE sales_invoices SET status = 'approved', number = $2, approved_by = $3, approved_at = $4 WHERE id = $1 AND status = 'draft' RETURNING *", [id, number, by, atIso])
    ).rows[0];
    return this.hydrate(r);
  }
  async cancelInvoice(id: string): Promise<Invoice | undefined> {
    const r = (await this.db.query("UPDATE sales_invoices SET status = 'cancelled' WHERE id = $1 AND status = 'draft' RETURNING *", [id])).rows[0];
    return this.hydrate(r);
  }
  async nextNumber(kind: InvoiceKind, year: number): Promise<number> {
    const r = (
      await this.db.query('INSERT INTO sales_invoice_counters (kind, year, last_no) VALUES ($1, $2, 1) ON CONFLICT (kind, year) DO UPDATE SET last_no = sales_invoice_counters.last_no + 1 RETURNING last_no', [kind, year])
    ).rows[0];
    return Number(r?.['last_no'] ?? 1);
  }
  async listCorrections(originalId: string): Promise<Invoice[]> {
    const rows = (await this.db.query('SELECT * FROM sales_invoices WHERE corrects_id = $1 ORDER BY created_at', [originalId])).rows;
    const out: Invoice[] = [];
    for (const r of rows) {
      const h = await this.hydrate(r);
      if (h) out.push(h);
    }
    return out;
  }
  async insertDispatch(d: Dispatch): Promise<{ dispatch: Dispatch; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO sales_invoice_dispatches (invoice_id, mode, status, ksef_ref, payload_sha256, dispatched_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *',
      [d.invoiceId, d.mode, d.status, d.ksefRef, d.payloadSha256, d.dispatchedBy, d.createdAt],
    );
    if (ins.rows[0]) return { dispatch: toDispatch(ins.rows[0]), created: true };
    const ex = await this.getDispatch(d.invoiceId);
    return { dispatch: ex ?? d, created: false };
  }
  async getDispatch(invoiceId: string): Promise<Dispatch | undefined> {
    const r = (await this.db.query('SELECT * FROM sales_invoice_dispatches WHERE invoice_id = $1', [invoiceId])).rows[0];
    return r ? toDispatch(r) : undefined;
  }
  async insertReceivableLink(l: ReceivableLink): Promise<{ link: ReceivableLink; created: boolean }> {
    const ins = await this.db.query('INSERT INTO sales_invoice_receivables (invoice_id, receivable_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING invoice_id', [l.invoiceId, l.receivableId, l.createdAt]);
    if (ins.rows[0]) return { link: l, created: true };
    const ex = await this.getReceivableLink(l.invoiceId);
    return { link: ex ?? l, created: false };
  }
  async getReceivableLink(invoiceId: string): Promise<ReceivableLink | undefined> {
    const r = (await this.db.query('SELECT * FROM sales_invoice_receivables WHERE invoice_id = $1', [invoiceId])).rows[0];
    return r ? { invoiceId: String(r['invoice_id']), receivableId: String(r['receivable_id']), createdAt: iso(r['created_at']) } : undefined;
  }
}
