import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 Task 8: zarzadzanie wiedza. Artykul wiedzy to szkic; publikuje czlowiek (intent.km.publish).

export interface Article extends FlowItem {
  slug: string;
  title: string;
  body: string;
  /** uuid wlasciciela merytorycznego (bez danych osobowych). */
  ownerRef: string;
  /** Termin przegladu YYYY-MM-DD. */
  reviewDue: string;
}

export interface Question {
  id: string;
  question: string;
  status: 'open' | 'answered';
  articleSlug: string | null;
  createdAt: string;
  answeredAt: string | null;
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const KM_PUBLISH_INTENT = intentSubject('km', 'publish');
export const KM_AGENT_ID = '00000000-0000-4000-8000-000000005309';
