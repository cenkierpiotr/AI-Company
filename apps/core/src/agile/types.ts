import { intentSubject } from '@acos/contracts';
// W49: typy modulu AGILE. Dane osobowe tylko jako odnosnik (ownerRef, id wykonawcy), reszta w pii_vault.

export const FIBONACCI_POINTS: readonly number[] = [1, 2, 3, 5, 8, 13, 21];
export type ItemStatus = 'backlog' | 'in_sprint' | 'done';
export type SprintStatus = 'planned' | 'active' | 'closed';

export interface BacklogItem {
  id: string;
  projectId: string;
  projectTitle: string;
  title: string;
  description: string;
  points: number;
  priority: number;
  status: ItemStatus;
  sprintId: string | null;
  ownerRef: string | null;
  doneOn: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Sprint {
  id: string;
  projectId: string;
  projectTitle: string;
  name: string;
  goal: string;
  startOn: string;
  endOn: string;
  status: SprintStatus;
  startedBy: string | null;
  closedBy: string | null;
  createdAt: string;
}

export interface SprintRetro {
  id: string;
  sprintId: string;
  projectId: string;
  status: 'open' | 'closed';
  closedBy: string | null;
  createdAt: string;
}
export type RetroKind = 'went_well' | 'improve' | 'action';
export const RETRO_KINDS: readonly RetroKind[] = ['went_well', 'improve', 'action'];
/** recorded = wpis informacyjny; proposed/approved/rejected dotyczy wylacznie akcji. */
export type RetroItemStatus = 'recorded' | 'proposed' | 'approved' | 'rejected';
export interface SprintRetroItem {
  id: string;
  retroId: string;
  kind: RetroKind;
  body: string;
  status: RetroItemStatus;
  decidedBy: string | null;
  createdAt: string;
}

export interface BurndownPoint {
  date: string;
  ideal: number;
  remaining: number;
}

/** Intencje, ktore agent tylko proponuje; decyzja zawsze po stronie czlowieka (inbox). */
export const AGILE_SPRINT_CLOSE_INTENT = intentSubject('agile', 'sprint_close');
export const AGILE_RETRO_ACTION_INTENT = intentSubject('agile', 'retro_action');
export const AGILE_SPRINT_PLANNER_ID = '00000000-0000-4000-8000-000000004931';
export const AGILE_RETRO_AGENT_ID = '00000000-0000-4000-8000-000000004932';
