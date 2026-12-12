import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 B+R: projekty badawczo-rozwojowe i zgloszenia patentowe. Zgloszenia to wylacznie szkice; sklada czlowiek (intent.rnd.patent_filing).

export interface RdProject {
  id: string;
  code: string;
  title: string;
  summary: string;
  createdBy: string;
  createdAt: string;
}

export interface PatentFiling extends FlowItem {
  projectId: string;
  title: string;
  abstract: string;
}

export const RND_PATENT_FILING_INTENT = intentSubject('rnd', 'patent_filing');
export const RND_AGENT_ID = '00000000-0000-4000-8000-000000005321';
