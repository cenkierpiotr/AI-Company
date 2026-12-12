import type { TaintLevel } from '@acos/contracts';

// M2-T09: przekazanie sprawy miedzy osobami i agentami. Tylko referencje, bez PII w tekscie.
export const REASON_CODES = ['leave', 'reassignment', 'termination', 'escalation', 'workload', 'other'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];
export type HandoverStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export interface HandoverContext {
  auditEntryIds: string[];
  piiRefs: string[];
  reasonPiiRef?: string;
}

export interface Handover {
  id: string;
  caseRef: string;
  fromPerson: string;
  toPerson: string;
  reasonCode: ReasonCode;
  context: HandoverContext;
  taint: TaintLevel;
  taintSources: string[];
  status: HandoverStatus;
  requestedBy: string;
  decidedBy: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export interface PersonInfo {
  id: string;
  kind: 'human' | 'agent';
  isActive: boolean;
}

export interface Actor {
  personId: string;
  role: string;
}

export interface HistoryEntry {
  id: string;
  action: string;
  actorKind: 'human' | 'agent' | 'system';
  at: Date;
}
