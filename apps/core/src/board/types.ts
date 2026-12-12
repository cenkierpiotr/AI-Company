import { intentSubject } from '@acos/contracts';
// W50 Task 5: typy modulu zarzadu (uchwaly, glosowania, posiedzenia, protokoly). Czlonkowie to uuid; podpis i glos tylko czlowiek.

export type ResolutionStatus = 'draft' | 'voting' | 'adopted' | 'rejected' | 'signed';
export type VoteChoice = 'for' | 'against' | 'abstain';
export type MeetingStatus = 'planned' | 'held';
export type MinutesStatus = 'draft' | 'signed';
export type SignatureKind = 'resolution' | 'minutes';

export interface BoardMember {
  memberRef: string;
  active: boolean;
  createdAt: string;
}

export interface Resolution {
  id: string;
  number: string;
  title: string;
  body: string;
  status: ResolutionStatus;
  signedBy: string | null;
  signedAt: string | null;
  createdAt: string;
}

export interface Vote {
  resolutionId: string;
  memberRef: string;
  choice: VoteChoice;
  castAt: string;
}

export interface Meeting {
  id: string;
  scheduledAt: string;
  agenda: string;
  status: MeetingStatus;
  createdAt: string;
}

export interface Minutes {
  id: string;
  meetingId: string;
  body: string;
  status: MinutesStatus;
  signedBy: string | null;
  signedAt: string | null;
  createdAt: string;
}

export interface Tally {
  for: number;
  against: number;
  abstain: number;
  activeMembers: number;
  quorum: boolean;
}

/** Prosba o podpis uchwaly lub protokolu: zawsze pozycja inboxu dla czlowieka. */
export const BOARD_SIGN_INTENT = intentSubject('board', 'sign');
export const BOARD_AGENT_ID = '00000000-0000-4000-8000-000000000771';
