import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 Task 3: relacje inwestorskie. Komunikaty to wylacznie szkice; publikuje czlowiek (intent.ir.publish).

export interface Announcement extends FlowItem {
  title: string;
  body: string;
}

export type ReportKind = 'annual' | 'half_year' | 'quarterly' | 'current';
export const REPORT_KINDS: readonly ReportKind[] = ['annual', 'half_year', 'quarterly', 'current'];

export interface CalendarEntry {
  id: string;
  kind: ReportKind;
  period: string;
  /** YYYY-MM-DD. */
  dueDate: string;
  note: string;
  createdAt: string;
}

export const IR_PUBLISH_INTENT = intentSubject('ir', 'publish');
export const IR_AGENT_ID = '00000000-0000-4000-8000-000000005303';
