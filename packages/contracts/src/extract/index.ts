import { z } from 'zod';

// Schematy wyjścia Quarantined LLM. Ścisłe (strictObject): każde obce pole,
// np. wstrzyknięta "instrukcja", powoduje odrzucenie całego wyniku.

export const ExtractKindSchema = z.enum(['invoice', 'email', 'attachment']);
export type ExtractKind = z.infer<typeof ExtractKindSchema>;

export const InvoiceExtractSchema = z.strictObject({
  vendor_name: z.string().max(200),
  invoice_number: z.string().max(64),
  total_minor: z.number().int().min(0),
  currency: z.enum(['PLN', 'EUR', 'USD']),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  summary: z.string().max(500),
});
export type InvoiceExtract = z.infer<typeof InvoiceExtractSchema>;

export const EmailExtractSchema = z.strictObject({
  sender_intent: z.enum(['question', 'request', 'complaint', 'info', 'other']),
  topic: z.string().max(200),
  summary: z.string().max(500),
});
export type EmailExtract = z.infer<typeof EmailExtractSchema>;

export const AttachmentExtractSchema = z.strictObject({
  document_type: z.enum(['invoice', 'contract', 'letter', 'report', 'other']),
  language: z.enum(['pl', 'en', 'other']),
  summary: z.string().max(500),
});
export type AttachmentExtract = z.infer<typeof AttachmentExtractSchema>;

export const EXTRACT_SCHEMAS = {
  invoice: InvoiceExtractSchema,
  email: EmailExtractSchema,
  attachment: AttachmentExtractSchema,
} as const;
