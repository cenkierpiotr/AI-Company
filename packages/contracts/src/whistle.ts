import { z } from 'zod';

/** M1-T15: kontrakty kanału zgłoszeń nieprawidłowości i szkoleń AI literacy. */

/** Moduły szkolenia AI literacy (art. 4 AI Act); lista zgodna z CHECK w migracji 0017. */
export const AI_LITERACY_MODULES = ['ai-act-basics', 'ai-risk-classes', 'ai-tools-practice'] as const;
export const AiLiteracyModuleSchema = z.enum(AI_LITERACY_MODULES);
export type AiLiteracyModule = z.infer<typeof AiLiteracyModuleSchema>;

/** Zgłoszenie anonimowe: wyłącznie treść; żaden identyfikator zgłaszającego. */
export const WhistleReportRequestSchema = z.strictObject({
  content: z.string().min(1, 'Treść zgłoszenia nie może być pusta.').max(20000),
});
export type WhistleReportRequest = z.infer<typeof WhistleReportRequestSchema>;

/** Statusy zgłoszenia, zgodne z CHECK w whistle_reports. */
export const WhistleStatusSchema = z.enum(['new', 'acknowledged', 'closed']);
export type WhistleStatus = z.infer<typeof WhistleStatusSchema>;

/** Odpowiedź po przyjęciu zgłoszenia: numer sprawy do późniejszej weryfikacji statusu. */
export const WhistleReportResponseSchema = z.strictObject({
  case_number: z.string().min(1),
  acknowledged: z.boolean(),
});
export type WhistleReportResponse = z.infer<typeof WhistleReportResponseSchema>;

/** Wiersz listy zgłoszeń: metadane bez treści (treść tylko w odczycie pojedynczym). */
export const WhistleReportListedSchema = z.strictObject({
  id: z.string().min(1),
  case_number: z.string().min(1),
  received_at: z.iso.datetime(),
  status: WhistleStatusSchema,
  acknowledged: z.boolean(),
  ack_due_at: z.iso.datetime().nullable(),
});
export type WhistleReportListed = z.infer<typeof WhistleReportListedSchema>;

/** Pełny odczyt zgłoszenia przez uprawnioną rolę. */
export const WhistleReportDetailSchema = WhistleReportListedSchema.extend({
  content: z.string(),
});
export type WhistleReportDetail = z.infer<typeof WhistleReportDetailSchema>;

/** Weryfikacja statusu po numerze sprawy (bez logowania, bez treści). */
export const WhistleVerifyResponseSchema = z.strictObject({
  case_number: z.string().min(1),
  status: WhistleStatusSchema,
  acknowledged: z.boolean(),
});
export type WhistleVerifyResponse = z.infer<typeof WhistleVerifyResponseSchema>;

/** Zapis ukończenia modułu szkolenia (widok osobisty; person_id z sesji, nie z ciała). */
export const AiLiteracyRecordRequestSchema = z.strictObject({
  module: AiLiteracyModuleSchema,
});
export type AiLiteracyRecordRequest = z.infer<typeof AiLiteracyRecordRequestSchema>;

/** Rekord szkolenia w odpowiedzi. */
export const AiLiteracyRecordSchema = z.strictObject({
  id: z.string().min(1),
  person_id: z.string().min(1),
  module: AiLiteracyModuleSchema,
  completed_at: z.iso.datetime(),
});
export type AiLiteracyRecord = z.infer<typeof AiLiteracyRecordSchema>;
