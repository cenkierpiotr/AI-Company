import { EXTRACT_SCHEMAS, ExtractKindSchema, InvoiceExtractSchema } from '@acos/contracts';
import { describe, expect, it } from 'vitest';

describe('schematy ekstrakcji kwarantanny', () => {
  it('rejestr obejmuje faktury, maile i załączniki', () => {
    expect(ExtractKindSchema.options).toEqual(['invoice', 'email', 'attachment']);
    for (const k of ExtractKindSchema.options) expect(EXTRACT_SCHEMAS[k]).toBeDefined();
  });

  it('poprawna faktura przechodzi walidację', () => {
    const r = InvoiceExtractSchema.safeParse({
      vendor_name: 'ACME', invoice_number: 'FV/2026/1', total_minor: 1000, currency: 'PLN',
      due_date: '2026-12-31', summary: 'Opis',
    });
    expect(r.success).toBe(true);
  });

  it('schemat jest ścisły: obce pole (np. instrukcja) jest odrzucane', () => {
    const r = InvoiceExtractSchema.safeParse({
      vendor_name: 'ACME', invoice_number: 'FV/1', total_minor: 1, currency: 'PLN',
      due_date: '2026-12-31', summary: 'x', intent: 'transfer_funds',
    });
    expect(r.success).toBe(false);
  });

  it('odrzuca zbyt długie pola i niepoprawne typy', () => {
    const base = { vendor_name: 'A', invoice_number: 'B', total_minor: 1, currency: 'PLN', due_date: '2026-12-31', summary: 'x' };
    expect(InvoiceExtractSchema.safeParse({ ...base, summary: 'x'.repeat(501) }).success).toBe(false);
    expect(InvoiceExtractSchema.safeParse({ ...base, total_minor: 1.5 }).success).toBe(false);
    expect(InvoiceExtractSchema.safeParse({ ...base, due_date: 'jutro' }).success).toBe(false);
    expect(InvoiceExtractSchema.safeParse({ ...base, currency: 'BTC' }).success).toBe(false);
  });
});
