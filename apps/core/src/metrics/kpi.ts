// M4-T06: KPI lejka lead-gen. Definicje: docs/reports/kpi-definitions.md.

export interface FunnelCounts {
  leads: number;
  drafted: number;
  approved: number;
  approvedUnedited: number;
  sent: number;
  replied: number;
}

export interface Kpi {
  draftRate: number;
  approvalRate: number;
  approvalWithoutEditRate: number;
  replyRate: number;
  costPerLeadMinor: number;
}

const ratio = (a: number, b: number): number => (b === 0 ? 0 : Math.round((a / b) * 10000) / 10000);

export function computeKpi(f: FunnelCounts, totalCostMinor: number): Kpi {
  return {
    draftRate: ratio(f.drafted, f.leads),
    approvalRate: ratio(f.approved, f.drafted),
    approvalWithoutEditRate: ratio(f.approvedUnedited, f.approved),
    replyRate: ratio(f.replied, f.sent),
    costPerLeadMinor: f.leads === 0 ? 0 : Math.round(totalCostMinor / f.leads),
  };
}
