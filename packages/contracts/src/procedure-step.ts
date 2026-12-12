import { z } from 'zod';

// M5-T03: krok procedury Lean SOP (jsonb w procedure_versions.steps).
// Walidacja strukturalna tutaj; regula "dokladnie jeden accountable, czlowiek" w apps/core/procedures.
const Id = z.uuid();

export const ProcedureRaciSchema = z.strictObject({
  responsible: z.array(Id).min(1),
  accountable: Id,
  consulted: z.array(Id).default([]),
  informed: z.array(Id).default([]),
});

export const ProcedureStepSchema = z.strictObject({
  no: z.number().int().min(1),
  action: z.string().min(1).max(500),
  raci: ProcedureRaciSchema,
  inputs: z.array(z.string().min(1).max(200)).default([]),
  outputs: z.array(z.string().min(1).max(200)).default([]),
  control_point: z.string().min(1).max(300).optional(),
  sla_hours: z.number().positive().max(24 * 365).optional(),
});

export const ProcedureStepsSchema = z.array(ProcedureStepSchema).min(1);

export type ProcedureStep = z.infer<typeof ProcedureStepSchema>;
export type ProcedureRaci = z.infer<typeof ProcedureRaciSchema>;
