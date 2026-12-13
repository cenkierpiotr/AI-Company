/**
 * Port zapisu do ERP (konektor `out`). Odrebny od `ErpAdapter` (erp-adapter), ktory jest tylko do odczytu.
 * Tryb `draft`: zadnych wywolan sieciowych, zwracany jest podglad ladunku. Tryb `execute`: wymaga `decisionRef`.
 */
export interface PartnerInput {
  /** Stabilny kod zewnetrzny kontrahenta (Odoo: res.partner.ref, Optima: kod). */
  code: string;
  name: string;
  taxId?: string;
  /** ISO 3166-1 alpha-2, domyslnie PL. */
  countryCode?: string;
  email?: string;
  street?: string;
  city?: string;
  zip?: string;
}

export interface DocumentLine {
  sku: string;
  description?: string;
  /** Ilosc jako liczba dodatnia. */
  quantity: number;
  /** Cena jednostkowa netto jako ciag dziesietny, np. "150.00". */
  unitPriceNet: string;
  /** Stawka VAT w procentach (uzywana przez Optime; Odoo bierze podatki z karty produktu). */
  vatRate?: number;
}

export interface SalesDocumentInput {
  /** Klucz idempotencji: ten sam klucz = jeden dokument w ERP. */
  idempotencyKey: string;
  partnerCode: string;
  /** YYYY-MM-DD */
  date: string;
  dueDate?: string;
  lines: DocumentLine[];
}

export interface WriteContext {
  /** Wymagane w trybie execute (identyfikator decyzji/akceptacji czlowieka). */
  decisionRef?: string;
}

export type WriteResult =
  | { status: 'draft'; preview: unknown }
  | { status: 'created' | 'deduplicated'; externalId: string; number?: string };

export interface ErpWritePort {
  upsertPartner(input: PartnerInput, ctx?: WriteContext): Promise<WriteResult>;
  /** Zamowienie sprzedazy (Odoo: sale.order). Optima: nieobslugiwane przez bramke, rzuca NOT_SUPPORTED. */
  createSalesOrder(input: SalesDocumentInput, ctx?: WriteContext): Promise<WriteResult>;
  /** Faktura sprzedazy w stanie roboczym/buforze. Nigdy nie ksieguje ani nie zatwierdza dokumentu. */
  createSalesInvoiceDraft(input: SalesDocumentInput, ctx?: WriteContext): Promise<WriteResult>;
}
