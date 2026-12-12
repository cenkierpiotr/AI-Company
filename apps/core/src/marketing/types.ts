// W47-T7: typy modulu marketingu. Odbiorcy to wylacznie identyfikatory kontaktow CRM (bez danych osobowych).

export type CampaignStatus = 'draft' | 'awaiting_approval' | 'approved' | 'rejected' | 'dispatched';
export type ComplianceStatus = 'unchecked' | 'passed' | 'failed';
export type ResponseKind = 'open' | 'click' | 'reply' | 'unsubscribe';
export const RESPONSE_KINDS: readonly ResponseKind[] = ['open', 'click', 'reply', 'unsubscribe'];

export interface Campaign {
  id: string;
  name: string;
  subject: string;
  body: string;
  status: CampaignStatus;
  complianceStatus: ComplianceStatus;
  sendAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface ComplianceIssue {
  code: 'NO_UNSUBSCRIBE' | 'UNSUPPORTED_CLAIM' | 'PRICE_IN_TEXT' | 'EMPTY';
  message: string;
}

export interface ComplianceResult {
  ok: boolean;
  issues: ComplianceIssue[];
}

export interface CampaignMetrics {
  audience: number;
  dispatched: number;
  open: number;
  click: number;
  reply: number;
  unsubscribe: number;
  /** Udzial odpowiedzi (reply) w odbiorcach, w punktach bazowych (bez liczb zmiennoprzecinkowych). */
  replyRateBp: number;
}

export type MarketingActor = { kind: 'human'; id: string } | { kind: 'agent'; id: string };
