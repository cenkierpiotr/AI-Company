import { createError, type ActionableError } from '@acos/contracts';
import { z } from 'zod';

// W6: plaszczyzna sterowania REST (spec 2026-11-30, "Glowne endpointy REST"): manifesty agentow, agenci,
// instancje procesow, kolejka zadan. Zadne z tych wywolan nie ma bezposredniego efektu zewnetrznego:
// agent powstaje jako szkic (draft), a aktywacja i wywolania z MCP wymagaja decyzji czlowieka (ADR-0014, ADR-0023).

export const FORBIDDEN_TOOLS = ['execute_safe_sql', 'vault_fetch_secret', 'publish_event'] as const;

export const ManifestSchema = z.strictObject({
  api_version: z.literal('v1alpha1'),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  role: z.string().trim().min(1).max(200),
  max_autonomy: z.number().int().min(1).max(4),
  skill_version_ids: z.array(z.string().uuid()).min(1).max(50),
  tools: z
    .array(z.string().regex(/^[a-z][a-z0-9_]{1,60}$/))
    .min(1)
    .max(32)
    .refine((t) => !t.some((x) => (FORBIDDEN_TOOLS as readonly string[]).includes(x)), 'zakazane narzedzie (execute_safe_sql, vault_fetch_secret, publish_event)'),
  department: z.string().regex(/^[a-z0-9_]{2,48}$/).optional(),
});
export type AgentManifest = z.infer<typeof ManifestSchema>;

export const StyleSchema = z.strictObject({
  role_code: z.string().regex(/^[a-z0-9_]{2,48}$/),
  tone: z.enum(['formal', 'neutral', 'warm', 'concise', 'direct']),
  traits: z.array(z.string().trim().min(1).max(80)).min(2).max(8),
  phrases: z.array(z.string().trim().min(1).max(80)).min(1).max(8),
});

export const CreateAgentSchema = z.strictObject({
  manifest_name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
  manifest_version: z.number().int().min(1).optional(),
  job_title: z.string().trim().min(1).max(120),
  department: z.string().regex(/^[a-z0-9_]{2,48}$/).optional(),
  style: StyleSchema.optional(),
  /** draft: tylko szkic; approval: dodatkowo wniosek o aktywacje do decyzji czlowieka. Aktywacji endpoint nie wykonuje. */
  mode: z.enum(['draft', 'approval']).default('draft'),
});
export type CreateAgentInput = z.infer<typeof CreateAgentSchema>;

export const StartInstanceSchema = z.strictObject({
  process: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,60}$/),
  entity_ref: z.string().trim().min(1).max(200).optional(),
});
export type StartInstanceInput = z.infer<typeof StartInstanceSchema>;

export const TASK_STATES = ['queued', 'running', 'done', 'failed'] as const;
export type TaskState = (typeof TASK_STATES)[number];

export interface Actor {
  kind: 'human' | 'agent' | 'mcp';
  id: string;
  role?: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface ManifestRecord {
  id: string;
  name: string;
  version: number;
  hash: string;
  maxAutonomy: number;
  spec: AgentManifest;
  created: boolean;
}

export type AgentStatus = 'draft' | 'pending_approval' | 'approved';
export interface AgentRecord {
  id: string;
  manifestId: string;
  manifestName: string;
  manifestVersion: number;
  jobTitle: string;
  department: string | null;
  style: z.infer<typeof StyleSchema> | null;
  status: AgentStatus;
  createdBy: string;
}

export type ProposalKind = 'manifest_register' | 'agent_create' | 'process_start' | 'agent_activation';
export type ProposalStatus = 'pending_approval' | 'approved' | 'rejected';
export interface ProposalRecord {
  id: string;
  kind: ProposalKind;
  payload: Record<string, unknown>;
  status: ProposalStatus;
  requestedBy: { kind: Actor['kind']; id: string };
  decidedBy: string | null;
}

export interface TaskView {
  id: string;
  instance_id: string;
  agent_id: string | null;
  type: string;
  state: TaskState;
  taint: string;
  available_at: string;
  attempts: number;
}
export interface TaskFilter {
  state?: TaskState;
  agentId?: string;
  type?: string;
  instanceId?: string;
  limit: number;
  cursor?: { at: string; id: string };
}

export class ControlPlaneError extends Error {
  constructor(readonly error: ActionableError) {
    super(error.message);
    this.name = 'ControlPlaneError';
  }
}

export const cpError = (code: Parameters<typeof createError>[0]['code'], message: string, cid: string): ControlPlaneError =>
  new ControlPlaneError(createError({ code, message, correlation_id: cid }));

export function encodeCursor(c: { at: string; id: string }): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}
export function decodeCursor(s: string): { at: string; id: string } | undefined {
  try {
    const v = JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as { at?: unknown; id?: unknown };
    return typeof v.at === 'string' && typeof v.id === 'string' && v.at.length < 40 && v.id.length < 80 ? { at: v.at, id: v.id } : undefined;
  } catch {
    return undefined;
  }
}
