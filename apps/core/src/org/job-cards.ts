import { z } from 'zod';
import { createError, type ActionableError } from '@acos/contracts';

// M2-T02: karta stanowiskowa. Wylacznie zakres obowiazkow, bez oceny osob (zal. III pkt 4):
// schemat jest strict, wiec dodatkowe pola (np. rating) sa odrzucane.

export const JobCardSchema = z
  .object({
    positionId: z.string().min(1),
    positionTitle: z.string().min(1),
    scope: z.string().min(1),
    responsibilities: z.array(z.string().min(1)),
    permissions: z.array(z.string().min(1)),
    approvalThresholds: z.array(
      z.object({ action: z.string().min(1), maxAmount: z.number().min(0), currency: z.string().min(1) }).strict(),
    ),
    kpis: z.array(z.object({ name: z.string().min(1), target: z.string().min(1) }).strict()),
    version: z.number().int().min(1),
  })
  .strict();

export type JobCard = z.infer<typeof JobCardSchema>;

export function parseJobCard(raw: unknown): JobCard {
  return JobCardSchema.parse(raw);
}

export function validateJobCard(raw: unknown): { ok: true; card: JobCard } | { ok: false; error: ActionableError } {
  const r = JobCardSchema.safeParse(raw);
  if (r.success) return { ok: true, card: r.data };
  return {
    ok: false,
    error: createError({
      code: 'VALIDATION_FAILED',
      message: 'Karta stanowiskowa nie przechodzi walidacji.',
      correlation_id: 'job-card',
      field_errors: r.error.issues.map((i) => ({ field: i.path.join('.') || '(root)', message: i.message })),
    }),
  };
}
