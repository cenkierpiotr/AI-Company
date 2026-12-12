import { intentSubject } from '@acos/contracts';
// W51 Task 5: typy modulu ITSM: zgloszenia IT, zmiany, SLA.

export const TICKET_KINDS = ['request', 'incident', 'change'] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];
export const PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
export type Priority = (typeof PRIORITIES)[number];
export const RISKS = ['low', 'medium', 'high'] as const;
export type Risk = (typeof RISKS)[number];

/** Czas reakcji SLA wg priorytetu (w minutach, tylko wewnetrzna stala wyliczajaca termin). */
export const SLA_MINUTES: Record<Priority, number> = { p1: 240, p2: 480, p3: 1440, p4: 4320 };

export interface Ticket {
  id: string;
  kind: TicketKind;
  title: string;
  priority: Priority;
  requesterRef: string;
  openedOn: string;
  status: 'new' | 'in_progress' | 'resolved' | 'closed';
  dueAt: string;
  resolvedAt: string | null;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
}

export interface Change {
  id: string;
  ticketId: string;
  risk: Risk;
  status: 'draft' | 'proposed' | 'approved' | 'rejected' | 'implemented';
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

/** Intencja zatwierdzenia zmiany IT (zawsze decyzja czlowieka). */
export const ITSM_CHANGE_INTENT = intentSubject('itsm', 'change_approve');
export const ITSM_AGENT_ID = '00000000-0000-4000-8000-000000512001';
