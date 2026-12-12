import { z } from 'zod';
import type { NamedQuery } from '../mcp/tools.js';

// M3-T09: nazwane zapytania domenowe P2P dla narzedzia MCP `query_domain`. Zadnego surowego SQL:
// agent podaje nazwe i parametry (Zod strict), wynik jest filtrowany schematem wyjscia (strict),
// wiec pole spoza schematu (np. numer rachunku, NIP) nigdy nie opuszcza zapytania.

const Id = z.string().min(1).max(64);
const Minor = z.number().int();

export const InvoiceView = z.strictObject({
  id: Id,
  number: z.string().max(128),
  vendorName: z.string().max(256).nullable(),
  currency: z.string().length(3),
  grossMinor: Minor,
  dueDate: z.string().nullable(),
  status: z.enum(['ingested', 'pending_aux', 'needs_attention']),
  taint: z.enum(['trusted', 'internal', 'untrusted']),
});
export type InvoiceView = z.infer<typeof InvoiceView>;

export const MatchView = z.strictObject({
  id: Id,
  invoiceId: Id,
  result: z.enum(['ok', 'mismatch', 'missing_doc']),
  mismatchFields: z.array(z.strictObject({ field: z.string(), sku: z.string().optional(), expected: z.union([z.number(), z.string()]), actual: z.union([z.number(), z.string()]) })),
  missingDocs: z.array(z.enum(['po', 'goods_receipt'])),
  category: z.string(),
});
export type MatchView = z.infer<typeof MatchView>;

export const VendorCheckView = z.strictObject({
  nipHash: z.string().regex(/^[0-9a-f]{64}$/),
  status: z.enum(['ok', 'blocked', 'needs_attention']),
  reasons: z.array(z.string()),
  mpp: z.boolean(),
  checkedAt: z.string(),
});
export type VendorCheckView = z.infer<typeof VendorCheckView>;

export const PaymentDraftView = z.strictObject({
  id: Id,
  invoiceId: Id,
  amountMinor: Minor,
  currency: z.string().length(3),
  splitPayment: z.boolean(),
  status: z.enum(['draft', 'awaiting_approval', 'approved', 'rejected']),
});
export type PaymentDraftView = z.infer<typeof PaymentDraftView>;

/** Port odczytu danych domenowych; implementacja Pg (tylko SELECT) w warstwie infrastruktury. */
export interface P2pReadModel {
  getInvoice(id: string): Promise<unknown | null>;
  listOpenInvoices(limit: number): Promise<unknown[]>;
  getMatch(invoiceId: string): Promise<unknown | null>;
  getVendorCheck(nipHash: string): Promise<unknown | null>;
  getPaymentDraft(invoiceId: string): Promise<unknown | null>;
}

export interface DomainQueryDef {
  name: string;
  description: string;
  schemaIn: z.ZodType<unknown>;
  schemaOut: z.ZodType<unknown>;
  readOnly: true;
  idempotent: true;
  requiresApproval: false;
  compensatedBy: null;
  /** untrusted gdy wynik niesie tresc z zewnatrz (faktura z IMAP/PDF), inaczej system. */
  taintSource: string;
}

const meta = { readOnly: true, idempotent: true, requiresApproval: false, compensatedBy: null } as const;

export const DOMAIN_QUERY_DEFS: readonly DomainQueryDef[] = [
  { name: 'get_invoice', description: 'Faktura po id (bez numeru rachunku i NIP).', schemaIn: z.strictObject({ invoiceId: Id }), schemaOut: InvoiceView, taintSource: 'system:db.invoices', ...meta },
  {
    name: 'list_open_invoices',
    description: 'Otwarte faktury (do przetworzenia), najnowsze pierwsze.',
    schemaIn: z.strictObject({ limit: z.number().int().min(1).max(100).default(20) }),
    schemaOut: InvoiceView,
    taintSource: 'system:db.invoices',
    ...meta,
  },
  { name: 'get_match', description: 'Ostatni wynik dopasowania 3-way dla faktury.', schemaIn: z.strictObject({ invoiceId: Id }), schemaOut: MatchView, taintSource: 'system:db.matches', ...meta },
  {
    name: 'get_vendor_check',
    description: 'Wynik weryfikacji kontrahenta po hashu NIP.',
    schemaIn: z.strictObject({ nipHash: z.string().regex(/^[0-9a-f]{64}$/) }),
    schemaOut: VendorCheckView,
    taintSource: 'system:db.counterparties',
    ...meta,
  },
  { name: 'get_payment_draft', description: 'Szkic platnosci dla faktury.', schemaIn: z.strictObject({ invoiceId: Id }), schemaOut: PaymentDraftView, taintSource: 'system:db.payment_drafts', ...meta },
];

export const DOMAIN_QUERY_NAMES: readonly string[] = DOMAIN_QUERY_DEFS.map((d) => d.name);

function def(name: string): DomainQueryDef {
  const d = DOMAIN_QUERY_DEFS.find((x) => x.name === name);
  if (!d) throw new Error(`brak definicji ${name}`);
  return d;
}

/** Wynik przechodzi przez schemat wyjscia; niezgodny wiersz to blad (nie ciche obciecie). */
function out(d: DomainQueryDef, row: unknown): Record<string, unknown> {
  return d.schemaOut.parse(row) as Record<string, unknown>;
}

export function buildP2pNamedQueries(read: P2pReadModel): Record<string, NamedQuery> {
  const mk = (name: string, run: (p: never) => Promise<unknown[]>): NamedQuery => {
    const d = def(name);
    return {
      description: d.description,
      params: d.schemaIn,
      taintSource: d.taintSource,
      run: async (p) => (await run(p as never)).map((r) => out(d, r)),
    };
  };
  const one = (r: unknown | null): unknown[] => (r === null ? [] : [r]);
  return {
    get_invoice: mk('get_invoice', async (p: { invoiceId: string }) => one(await read.getInvoice(p.invoiceId))),
    list_open_invoices: mk('list_open_invoices', async (p: { limit: number }) => read.listOpenInvoices(p.limit)),
    get_match: mk('get_match', async (p: { invoiceId: string }) => one(await read.getMatch(p.invoiceId))),
    get_vendor_check: mk('get_vendor_check', async (p: { nipHash: string }) => one(await read.getVendorCheck(p.nipHash))),
    get_payment_draft: mk('get_payment_draft', async (p: { invoiceId: string }) => one(await read.getPaymentDraft(p.invoiceId))),
  };
}

/** Prosta atrapa w pamieci (testy, lokalny dev). */
export class InMemoryP2pReadModel implements P2pReadModel {
  invoices: unknown[] = [];
  matches = new Map<string, unknown>();
  vendors = new Map<string, unknown>();
  drafts = new Map<string, unknown>();
  async getInvoice(id: string): Promise<unknown | null> {
    return this.invoices.find((i) => (i as { id: string }).id === id) ?? null;
  }
  async listOpenInvoices(limit: number): Promise<unknown[]> {
    return this.invoices.slice(0, limit);
  }
  async getMatch(invoiceId: string): Promise<unknown | null> {
    return this.matches.get(invoiceId) ?? null;
  }
  async getVendorCheck(nipHash: string): Promise<unknown | null> {
    return this.vendors.get(nipHash) ?? null;
  }
  async getPaymentDraft(invoiceId: string): Promise<unknown | null> {
    return this.drafts.get(invoiceId) ?? null;
  }
}
