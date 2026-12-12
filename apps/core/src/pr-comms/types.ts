import { intentSubject } from '@acos/contracts';
// W53 Task 2: PR i komunikacja. Komunikaty i oswiadczenia kryzysowe to wylacznie szkice do zatwierdzenia przez czlowieka.

export type StatementKind = 'press_release' | 'crisis_holding' | 'crisis_update';
export const STATEMENT_KINDS: readonly StatementKind[] = ['press_release', 'crisis_holding', 'crisis_update'];
export type StatementStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'published';
export type Sentiment = 'positive' | 'neutral' | 'negative';
export const SENTIMENTS: readonly Sentiment[] = ['positive', 'neutral', 'negative'];

export interface Statement {
  id: string;
  kind: StatementKind;
  title: string;
  body: string;
  status: StatementStatus;
  /** Komunikaty kryzysowe: pozycja inboxu o wysokim priorytecie. */
  urgent: boolean;
  draftedBy: string;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
  publishedAt: string | null;
}

export interface Mention {
  id: string;
  /** Klucz idempotencji z monitoringu mediow. */
  externalId: string;
  source: string;
  headline: string;
  sentiment: Sentiment;
  seenAt: string;
}

export const PR_PUBLISH_INTENT = intentSubject('pr', 'publish');
export const PR_AGENT_ID = '00000000-0000-4000-8000-000000005301';
