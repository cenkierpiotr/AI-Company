import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import type { ProcessDefinition } from '../process/engine.js';

// M3-T11: definicja procesu P2P (processes/p2p.yaml) i manifesty agentow (agents/p2p/*.yaml).
// Schematy sa strict: nieznane pole (np. surowy SQL, kanal czatu) odrzuca walidacja (fail closed).

export const P2P_STEP_IDS = ['ingest', 'verify_counterparty', 'match', 'propose_payment_draft', 'approval'] as const;
export type P2pStepId = (typeof P2P_STEP_IDS)[number];

const AssignStep = z.strictObject({
  id: z.enum(['ingest', 'verify_counterparty', 'match', 'propose_payment_draft']),
  kind: z.literal('assign_task'),
  agent: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  task_type: z.string().regex(/^p2p\.[a-z_]+$/),
});
const ApprovalStep = z.strictObject({
  id: z.literal('approval'),
  kind: z.literal('approval'),
  zone: z.literal('critical'),
  intent_type: z.string().regex(/^intent\.payment\.[a-z_]+$/),
});

const ProcessFile = z
  .strictObject({
    id: z.string().uuid(),
    name: z.literal('p2p'),
    trigger: z.strictObject({ event_type: z.string().regex(/^evt\.[a-z_]+\.[a-z_]+$/) }),
    steps: z.array(z.union([AssignStep, ApprovalStep])).length(P2P_STEP_IDS.length),
  })
  .superRefine((p, ctx) => {
    const ids = p.steps.map((s) => s.id);
    if (ids.join(',') !== P2P_STEP_IDS.join(',')) {
      ctx.addIssue({ code: 'custom', message: `kroki musza byc w kolejnosci: ${P2P_STEP_IDS.join(', ')}` });
    }
    if (p.steps.filter((s) => s.kind === 'approval').length !== 1) {
      ctx.addIssue({ code: 'custom', message: 'dokladnie jedna decyzja czlowieka (krok approval)' });
    }
  });
export type P2pProcessSpec = z.infer<typeof ProcessFile>;

export const AgentSpecSchema = z.strictObject({
  api_version: z.literal('v1alpha1'),
  name: z.string().regex(/^p2p-[a-z]+$/),
  role: z.string().min(1).max(200),
  /** Agenci P2P maja sufit L1: tylko propozycje, zadnej samodzielnej akcji zewnetrznej. */
  max_autonomy: z.literal(1),
  skill_version_ids: z.array(z.string().uuid()).min(1),
  /** Jedyne narzedzie danych: nazwane zapytania (bez surowego SQL). */
  tools: z.array(z.literal('query_domain')).min(1),
  approval: z.strictObject({ payment_threshold_minor: z.number().int().min(0) }),
  inbox_zones: z.strictObject({
    payment: z.literal('critical').optional(),
    untrusted: z.literal('attention'),
    routine: z.literal('routine'),
  }),
});
export type P2pAgentSpec = z.infer<typeof AgentSpecSchema>;

export function parseP2pProcess(text: string): P2pProcessSpec {
  return ProcessFile.parse(parse(text));
}
export function parseP2pAgent(text: string): P2pAgentSpec {
  return AgentSpecSchema.parse(parse(text));
}

/** Kroki przydzialu zadan jako definicja dla silnika procesow (krok approval jest po stronie czlowieka). */
export function toProcessDefinition(spec: P2pProcessSpec): ProcessDefinition {
  return {
    id: spec.id,
    name: spec.name,
    dsl: {
      trigger: { event_type: spec.trigger.event_type },
      steps: spec.steps.flatMap((s) => (s.kind === 'assign_task' ? [{ kind: 'assign_task' as const, agent_id: s.agent, task_type: s.task_type }] : [])),
    },
  };
}

export interface P2pSpec {
  process: P2pProcessSpec;
  agents: P2pAgentSpec[];
}

/** Wczytanie i spojnosc: kazdy agent z kroku procesu ma manifest, brak nadmiarowych. */
export function loadP2pSpec(root: string): P2pSpec {
  const process = parseP2pProcess(readFileSync(join(root, 'processes/p2p.yaml'), 'utf8'));
  const dir = join(root, 'agents/p2p');
  const agents = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => parseP2pAgent(readFileSync(join(dir, f), 'utf8')));
  const used = new Set(process.steps.flatMap((s) => (s.kind === 'assign_task' ? [s.agent] : [])));
  const have = new Set(agents.map((a) => a.name));
  for (const a of used) if (!have.has(a)) throw new Error(`Brak manifestu agenta ${a}`);
  for (const a of have) if (!used.has(a)) throw new Error(`Manifest agenta ${a} nie jest uzyty w procesie`);
  return { process, agents };
}
