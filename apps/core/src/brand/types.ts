// M2-T11: Brand Kit i szablony pism. Tylko dane firmy i placeholdery, bez PII osoby.
export const TEMPLATE_KINDS = ['letterhead', 'footer', 'signature'] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export type TemplateStatus = 'pending' | 'approved' | 'rejected';

export interface BrandKitInput {
  companyName: string;
  companyLine: string;
  contactEmail: string;
  primaryColor: string;
  logoUrl?: string;
  logoBytes?: number;
}
export interface BrandKit extends BrandKitInput {
  version: number;
  updatedBy: string;
  createdAt: Date;
}

export interface LetterheadTemplate {
  id: string;
  kind: TemplateKind;
  version: number;
  html: string;
  status: TemplateStatus;
  requestedBy: string;
  approvedBy: string | null;
  createdAt: Date;
  decidedAt: Date | null;
}

export interface Actor {
  personId: string;
  role: 'admin' | 'user';
}

export const MAX_LOGO_BYTES = 524_288;
