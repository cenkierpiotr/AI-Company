import { z } from 'zod';

// W7: DSL procesu v2 (DAG). Kroki z `needs` tworza graf; bez `needs` w calej definicji kroki ida lancuchowo
// (zgodnosc wsteczna z processes/*.yaml i dsl.steps silnika v0). Walidacja cykli i brakujacych zaleznosci tutaj.

export const STEP_KINDS = ['assign_task', 'approval', 'wait_event', 'branch', 'call_domain'] as const;
export type StepKind = (typeof STEP_KINDS)[number];

const StepId = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

const Retry = z.strictObject({
  max_attempts: z.number().int().min(1).max(10),
  backoff_s: z.number().int().min(0).max(86_400).default(0),
});

const Compensation = z.union([
  z.strictObject({ kind: z.literal('assign_task'), agent: z.string().min(1).max(100), task_type: z.string().min(1).max(100) }),
  z.strictObject({
    kind: z.literal('call_domain'),
    domain: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/),
    action: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/),
  }),
]);
export type StepCompensation = z.infer<typeof Compensation>;

const Condition = z.strictObject({
  // "krok.sciezka.do.pola" (wynik kroku) albo "context.sciezka".
  field: z.string().regex(/^[a-z][a-z0-9_]*(\.[A-Za-z0-9_]+)*$/),
  op: z.enum(['eq', 'neq', 'gt', 'lt', 'exists']),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type StepCondition = z.infer<typeof Condition>;

// Pola wspolne. Nieznane pola (np. `agent_id` w v0, `zone`) przepuszczamy: zgodnosc wsteczna z istniejacymi YAML.
const Common = {
  id: StepId.optional(),
  needs: z.array(StepId).max(64).optional(),
  timeout_s: z.number().int().min(1).max(30 * 86_400).optional(),
  retry: Retry.optional(),
  compensate: Compensation.optional(),
};

export const ProcessStepSchema = z.discriminatedUnion('kind', [
  z.looseObject({ ...Common, kind: z.literal('assign_task'), agent: z.string().optional(), agent_id: z.string().optional(), task_type: z.string().min(1) }),
  z.looseObject({ ...Common, kind: z.literal('approval'), zone: z.string().optional(), intent_type: z.string().optional() }),
  z.looseObject({ ...Common, kind: z.literal('wait_event'), event_type: z.string().min(1) }),
  z.looseObject({
    ...Common,
    kind: z.literal('branch'),
    condition: Condition,
    on_true: z.array(StepId).max(64).default([]),
    on_false: z.array(StepId).max(64).default([]),
  }),
  // Tylko szkic: wywolanie domeny nigdy nie wykonuje skutku zewnetrznego bez decyzji czlowieka.
  z.looseObject({
    ...Common,
    kind: z.literal('call_domain'),
    domain: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/),
    action: z.string().regex(/^[a-z][a-z0-9_.]{0,63}$/),
    mode: z.literal('draft').default('draft'),
  }),
]);
export type ProcessStep = z.infer<typeof ProcessStepSchema>;

/** Krok po normalizacji: id i needs zawsze ustawione. */
export type NormalizedStep = ProcessStep & { id: string; needs: string[] };

/** Nadaje id (`s1`, `s2`, ...) i sklada lancuch, gdy zadna definicja nie uzywa `needs`. */
export function normalizeSteps(steps: readonly ProcessStep[]): NormalizedStep[] {
  const anyNeeds = steps.some((s) => s.needs !== undefined);
  return steps.map((s, i) => {
    const id = s.id ?? `s${i + 1}`;
    const prev = i > 0 ? (steps[i - 1]?.id ?? `s${i}`) : undefined;
    const needs = s.needs ?? (anyNeeds || prev === undefined ? [] : [prev]);
    return { ...s, id, needs };
  });
}

/** Zwraca liste bledow DAG (pusta = OK): duplikaty id, brakujace zaleznosci, cykle, cele galezi. */
export function validateDag(steps: readonly ProcessStep[]): string[] {
  const errs: string[] = [];
  const norm = normalizeSteps(steps);
  const ids = new Set<string>();
  for (const s of norm) {
    if (ids.has(s.id)) errs.push(`duplikat id kroku: ${s.id}`);
    ids.add(s.id);
  }
  for (const s of norm) {
    for (const n of s.needs) {
      if (n === s.id) errs.push(`krok ${s.id} zalezy od samego siebie`);
      else if (!ids.has(n)) errs.push(`krok ${s.id} zalezy od nieistniejacego kroku ${n}`);
    }
    if (s.kind === 'branch') {
      for (const t of [...s.on_true, ...s.on_false]) {
        const target = norm.find((x) => x.id === t);
        if (!target) errs.push(`galaz ${s.id} wskazuje nieistniejacy krok ${t}`);
        else if (!target.needs.includes(s.id)) errs.push(`cel galezi ${t} musi miec ${s.id} w needs`);
      }
    }
    if (s.compensate && (s.kind === 'approval' || s.kind === 'wait_event' || s.kind === 'branch')) {
      errs.push(`krok ${s.id} (${s.kind}) nie moze miec kompensacji`);
    }
  }
  // Kahn: nieprzetworzone wierzcholki = cykl.
  const indeg = new Map<string, number>();
  for (const s of norm) indeg.set(s.id, s.needs.filter((n) => ids.has(n) && n !== s.id).length);
  const queue = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  let seen = 0;
  while (queue.length > 0) {
    const cur = queue.shift() as string;
    seen++;
    for (const s of norm) {
      if (s.needs.includes(cur) && cur !== s.id) {
        const d = (indeg.get(s.id) ?? 0) - 1;
        indeg.set(s.id, d);
        if (d === 0) queue.push(s.id);
      }
    }
  }
  if (seen < norm.length) errs.push('wykryto cykl w zaleznosciach krokow');
  return errs;
}

export const ProcessDslSchema = z
  .looseObject({
    trigger: z.looseObject({ event_type: z.string().min(1) }),
    steps: z.array(ProcessStepSchema).min(1).max(200),
  })
  .superRefine((p, ctx) => {
    for (const message of validateDag(p.steps)) ctx.addIssue({ code: 'custom', message, path: ['steps'] });
  });
export type ProcessDsl = z.infer<typeof ProcessDslSchema>;

export function processDslJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ProcessDslSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
}
