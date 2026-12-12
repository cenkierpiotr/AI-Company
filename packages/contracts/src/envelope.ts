import { z } from 'zod';
import { TaintLevelSchema, classifyTaintSource, deriveTaint } from './taint.js';

export const MAX_DEPTH = 5;

const URN_UUID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const urn = z.string().regex(URN_UUID);
const nonEmpty = z.string().min(1);

const base = {
  id: urn,
  instance: nonEmpty,
  spec_version: nonEmpty,
  schema_version: z.string().regex(SEMVER),
  type: nonEmpty,
  source: nonEmpty,
  actor: z.strictObject({ kind: z.enum(['human', 'agent', 'system']), id: nonEmpty }),
  intent_id: urn,
  causation_depth: z.number().int().min(0).max(MAX_DEPTH),
  correlation_id: urn,
  causation_id: urn,
  idempotency_key: nonEmpty,
  ts: z.string().regex(ISO_UTC).refine((s) => !Number.isNaN(Date.parse(s)), 'niepoprawna data'),
  meta: z.strictObject({ confidence_score: z.number().min(0).max(1).optional() }).optional(),
  payload: z.record(z.string(), z.unknown()),
};

export const EnvelopeSchema = z.strictObject({
  ...base,
  taint: z.strictObject({ level: TaintLevelSchema, sources: z.array(z.string()) }),
});
export type Envelope = z.infer<typeof EnvelopeSchema>;

// Wejscie od producenta: taint.level jest ignorowany (przeliczany ze zrodel).
const IncomingSchema = z.strictObject({
  ...base,
  taint: z.strictObject({ level: z.unknown().optional(), sources: z.array(z.string()) }),
});

export function parseEnvelope(raw: unknown): Envelope {
  const incoming = IncomingSchema.parse(raw);
  const level = deriveTaint(incoming.taint.sources.map(classifyTaintSource));
  return EnvelopeSchema.parse({ ...incoming, taint: { level, sources: incoming.taint.sources } });
}

export function envelopeJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(EnvelopeSchema) as Record<string, unknown>;
}
