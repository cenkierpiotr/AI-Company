import { intentSubject } from '@acos/contracts';
// W51 Task 8: typy modulu ubezpieczen: polisy, szkody (szkice), odnowienia. Bez kwot i skladek.

export const POLICY_KINDS = ['property', 'liability', 'fleet', 'cyber', 'health'] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];
export const CLAIM_CATEGORIES = ['damage', 'theft', 'liability', 'other'] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export interface InsPolicy {
  id: string;
  number: string;
  kind: PolicyKind;
  insurer: string;
  startOn: string;
  endOn: string;
  ownerRef: string;
  status: 'active' | 'cancelled';
  cancelledBy: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface Claim {
  id: string;
  policyId: string;
  occurredOn: string;
  category: ClaimCategory;
  status: 'draft' | 'proposed' | 'submitted' | 'settled' | 'rejected';
  submittedBy: string | null;
  submittedAt: string | null;
  resolvedBy: string | null;
  resolvedOn: string | null;
  createdAt: string;
}

export interface Renewal {
  id: string;
  policyId: string;
  renewalOn: string;
  status: 'planned' | 'proposed' | 'decided';
  decision: 'renew' | 'not_renew' | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** Port: wyslanie zgloszenia szkody do ubezpieczyciela (dzialanie wychodzace). Domyslnie fake. */
export interface InsurerGateway {
  submitClaim(claim: { claimId: string; policyNumber: string; occurredOn: string; category: ClaimCategory }): Promise<{ reference: string }>;
}

export class FakeInsurerGateway implements InsurerGateway {
  readonly sent: Array<{ claimId: string; policyNumber: string }> = [];
  async submitClaim(c: { claimId: string; policyNumber: string; occurredOn: string; category: ClaimCategory }): Promise<{ reference: string }> {
    this.sent.push({ claimId: c.claimId, policyNumber: c.policyNumber });
    return { reference: `FAKE-${c.claimId.slice(-6)}` };
  }
}

/** Intencje (zawsze decyzja czlowieka). */
export const INSURANCE_CLAIM_INTENT = intentSubject('insurance', 'claim_submit');
export const INSURANCE_RENEWAL_INTENT = intentSubject('insurance', 'renewal_decide');
export const INSURANCE_AGENT_ID = '00000000-0000-4000-8000-000000515001';
