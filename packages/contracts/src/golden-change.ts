import { z } from 'zod';
import {
  GoldenRuleControlSchema,
  GoldenRuleSchema,
  GoldenRuleSeveritySchema,
  GoldenRuleTriggerSchema,
  type GoldenRule,
} from './golden-rules.js';

// OIC-T12: przepływ zmiany złotej reguły przez człowieka (propozycja -> decyzja -> nowa wersja, ADR-0013).
// Zasada nadrzędna: status reguły i dane zatwierdzenia nigdy nie pochodzą z propozycji, tylko z decyzji człowieka.

// Patch obejmuje wyłącznie pola merytoryczne. strictObject odrzuca status, approvedBy, version, history, reviewDueAt itd.
export const GoldenRulePatchSchema = z
  .strictObject({
    title: z.string().min(5).max(90),
    statement: z.string().min(20),
    severity: GoldenRuleSeveritySchema,
    owner: z.string().regex(/^[a-z][a-z0-9_]*$/),
    control: GoldenRuleControlSchema,
    trigger: GoldenRuleTriggerSchema,
    maxAutonomy: z.number().int().min(1).max(4),
    regulated: z.boolean(),
    playbook: z.array(z.string().min(5)).min(2).max(8),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'Patch nie może być pusty.');
export type GoldenRulePatch = z.infer<typeof GoldenRulePatchSchema>;

export const GoldenChangeProposalInputSchema = z.strictObject({
  ruleId: z.string().regex(/^GR-[A-Z]{3}-\d{3}$/),
  baseVersion: z.number().int().min(1),
  patch: GoldenRulePatchSchema,
  reason: z.string().min(10).max(500),
});
export type GoldenChangeProposalInput = z.infer<typeof GoldenChangeProposalInputSchema>;

export const GOLDEN_CHANGE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type GoldenChangeStatus = (typeof GOLDEN_CHANGE_STATUSES)[number];

export interface GoldenChangeProposal {
  id: string;
  ruleId: string;
  baseVersion: number;
  // Autor w postaci "agent:<id>" lub "human:<id>".
  proposedBy: string;
  patch: GoldenRulePatch;
  reason: string;
  status: GoldenChangeStatus;
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  newVersion?: number;
}

export type DeciderRole = 'admin' | 'approver' | 'viewer' | 'compliance';
export interface ChangeDecider {
  kind: 'human' | 'agent' | 'system';
  id: string;
  role: DeciderRole;
}

export type ChangeDecisionDenial =
  | 'not_human'
  | 'role'
  | 'self_approval'
  | 'compliance_required'
  | 'stale_base'
  | 'not_pending';
export type ChangeDecisionCheck = { ok: true } | { ok: false; reason: ChangeDecisionDenial };

// Reguły decyzji: tylko człowiek, tylko approver/compliance/admin, nigdy autor, reguła regulowana wyłącznie compliance.
export function checkChangeDecision(input: {
  proposal: GoldenChangeProposal;
  rule: GoldenRule;
  decider: ChangeDecider;
}): ChangeDecisionCheck {
  const { proposal, rule, decider } = input;
  if (decider.kind !== 'human') return { ok: false, reason: 'not_human' };
  if (proposal.status !== 'pending') return { ok: false, reason: 'not_pending' };
  if (!['approver', 'compliance', 'admin'].includes(decider.role)) return { ok: false, reason: 'role' };
  if (proposal.proposedBy === `human:${decider.id}`) return { ok: false, reason: 'self_approval' };
  const needsCompliance = rule.regulated || proposal.patch.regulated === true;
  if (needsCompliance && decider.role !== 'compliance') return { ok: false, reason: 'compliance_required' };
  if (proposal.baseVersion !== rule.version) return { ok: false, reason: 'stale_base' };
  return { ok: true };
}

const DAY_MS = 86_400_000;
export const MAX_REVIEW_HORIZON_DAYS = 400;
const dayNum = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;

// Zatwierdzenie zmiany: poprzednia wersja trafia do historii, nowa dostaje status approved, człowieka i termin przeglądu.
export function applyApprovedChange(input: {
  rule: GoldenRule;
  proposal: GoldenChangeProposal;
  decider: ChangeDecider;
  reviewDueAt: string;
  today: string;
}): GoldenRule {
  const { rule, proposal, decider, reviewDueAt, today } = input;
  const check = checkChangeDecision({ proposal, rule, decider });
  if (!check.ok) throw new Error(`Decyzja niedozwolona: ${check.reason}`);
  const days = dayNum(reviewDueAt) - dayNum(today);
  if (!Number.isFinite(days) || days < 1 || days > MAX_REVIEW_HORIZON_DAYS) {
    throw new Error(`Termin przeglądu musi być w przyszłości i nie dalej niż ${MAX_REVIEW_HORIZON_DAYS} dni (termin: ${reviewDueAt}).`);
  }
  const { history, ...current } = rule;
  const snapshot = { ...current, changeNote: `Wersja ${rule.version} zastąpiona: ${proposal.reason}`.slice(0, 500) };
  return GoldenRuleSchema.parse({
    ...current,
    ...proposal.patch,
    version: rule.version + 1,
    status: 'approved',
    approvedBy: `human:${decider.id}`,
    approvedAt: today,
    reviewDueAt,
    history: [...history, snapshot],
  });
}
