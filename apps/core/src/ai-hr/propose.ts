// M6-T05: AI HR dotyczy wylacznie agentow (manifesty), nigdy ludzi. Propozycje to szkice do zatwierdzenia czlowieka.

export interface AgentMetrics {
  agentId: string;
  decisions: number;
  rejections: number;
  incidents: number;
  tokenCost: number;
}

export type ProposalKind = 'keep' | 'degrade' | 'retire';

export interface AgentProposal {
  agentId: string;
  kind: ProposalKind;
  status: 'draft';
  evidence: { rejectionRate: number; incidents: number; tokenCost: number; decisions: number };
}

export interface HrThresholds {
  minDecisions: number;
  degradeRejectionRate: number;
  retireRejectionRate: number;
  retireIncidents: number;
}

export const DEFAULT_THRESHOLDS: HrThresholds = { minDecisions: 20, degradeRejectionRate: 0.25, retireRejectionRate: 0.5, retireIncidents: 3 };

export function proposeForAgent(m: AgentMetrics, t: HrThresholds = DEFAULT_THRESHOLDS): AgentProposal {
  const rate = m.decisions > 0 ? m.rejections / m.decisions : 0;
  let kind: ProposalKind = 'keep';
  if (m.decisions >= t.minDecisions) {
    if (rate >= t.retireRejectionRate || m.incidents >= t.retireIncidents) kind = 'retire';
    else if (rate >= t.degradeRejectionRate || m.incidents > 0) kind = 'degrade';
  } else if (m.incidents >= t.retireIncidents) kind = 'retire';
  return { agentId: m.agentId, kind, status: 'draft', evidence: { rejectionRate: rate, incidents: m.incidents, tokenCost: m.tokenCost, decisions: m.decisions } };
}
