import { z } from 'zod';
import { TaintLevelSchema } from './taint.js';

export const INBOX_ZONES = ['critical', 'attention', 'routine'] as const;
export const InboxZoneSchema = z.enum(INBOX_ZONES);
export type InboxZone = z.infer<typeof InboxZoneSchema>;

export const InboxStatusSchema = z.enum(['pending', 'approved_draft', 'rejected']);
export type InboxStatus = z.infer<typeof InboxStatusSchema>;

export const DecisionKindSchema = z.enum(['approve', 'edit', 'reject']);
export type DecisionKind = z.infer<typeof DecisionKindSchema>;

// Wymagane tarcie poznawcze przed decyzją (T09). Bez ujawniania, czy pozycja jest kontrolna lub próbką audytu.
export const InboxFrictionSchema = z.strictObject({
  min_dwell_ms: z.number().int().nonnegative(),
  required_sections: z.number().int().nonnegative(),
});
export type InboxFriction = z.infer<typeof InboxFrictionSchema>;

// Pozycja inboxu widoczna przez API: wyłącznie metadane, bez treści i bez PII.
export const InboxItemSchema = z.strictObject({
  id: z.uuid(),
  intent_id: z.uuid(),
  agent_id: z.string().nullable(),
  type: z.string(),
  zone: InboxZoneSchema,
  status: InboxStatusSchema,
  requires_content_preview: z.boolean(),
  approver_id: z.uuid().nullable(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  friction: InboxFrictionSchema,
});
export type InboxItemDto = z.infer<typeof InboxItemSchema>;

export const InboxListSchema = z.strictObject({ items: z.array(InboxItemSchema) });

export const DecisionResponseSchema = z.strictObject({
  id: z.uuid(),
  status: InboxStatusSchema,
  decision: DecisionKindSchema,
  replayed: z.boolean(),
});
export type DecisionResponse = z.infer<typeof DecisionResponseSchema>;

// Treść szkicu dla widoku WYSIWYA (T08): osobny endpoint, bo lista zawiera wyłącznie metadane.
export const InboxDraftSchema = z.strictObject({
  type: z.string(),
  taint: TaintLevelSchema,
  payload: z.record(z.string(), z.unknown()),
  ai_generated: z.literal(true).optional(),
  ai_label: z.string().optional(),
});
export type InboxDraft = z.infer<typeof InboxDraftSchema>;

const ZoneMetricsSchema = z.strictObject({ count: z.number().int(), median_decision_ms: z.number().nullable() });

// Metryki decyzji: wyłącznie zbiorcze. Brak jakiegokolwiek identyfikatora osoby (compliance, zał. III).
export const DecisionMetricsSchema = z.strictObject({
  total: z.number().int(),
  median_decision_ms: z.number().nullable(),
  edit_rate: z.number(),
  audit_samples: z.number().int(),
  control: z.strictObject({
    shown: z.number().int(),
    caught: z.number().int(),
    missed: z.number().int(),
    hit_rate: z.number().nullable(),
  }),
  by_zone: z.strictObject({ critical: ZoneMetricsSchema, attention: ZoneMetricsSchema, routine: ZoneMetricsSchema }),
});
export type DecisionMetricsDto = z.infer<typeof DecisionMetricsSchema>;
