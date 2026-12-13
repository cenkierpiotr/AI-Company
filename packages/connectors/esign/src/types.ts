export interface EsignDocument {
  name: string;
  mime: string;
  bytes: Buffer;
}

export interface EsignSigner {
  name: string;
  email: string;
}

export interface EsignApproval {
  zone: 'critical' | 'normal';
  approvedBy: string | null;
}

export interface EnvelopeRequest {
  title: string;
  docs: EsignDocument[];
  signers: EsignSigner[];
  /** Ten sam klucz = jeden skutek (jedna koperta u dostawcy). */
  idempotencyKey: string;
  /** Wymagane w trybie execute. */
  decisionRef?: string;
  approval?: EsignApproval;
}

export type EnvelopeStatus = 'draft' | 'sent' | 'completed' | 'declined' | 'expired' | 'failed';

export interface EnvelopeResult {
  id: string;
  status: EnvelopeStatus;
  /** true, gdy to powtorzenie wczesniejszego wywolania z tym samym kluczem. */
  reused: boolean;
}

export interface SignedArtifact {
  name: string;
  mime: string;
  bytes: Buffer;
}

export interface EsignPort {
  createEnvelope(req: EnvelopeRequest): Promise<EnvelopeResult>;
  status(id: string): Promise<EnvelopeStatus>;
  download(id: string): Promise<SignedArtifact[]>;
}

export const DECISION_REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/;
export const MAX_DOC_BYTES = 20 * 1024 * 1024;
