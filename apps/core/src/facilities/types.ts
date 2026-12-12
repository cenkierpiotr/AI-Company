import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 Task 4: nieruchomosci i biuro. Zgloszenia serwisowe plus umowy najmu jako szkice (intent.facilities.lease).

export type RequestCategory = 'maintenance' | 'cleaning' | 'security' | 'it' | 'other';
export const REQUEST_CATEGORIES: readonly RequestCategory[] = ['maintenance', 'cleaning', 'security', 'it', 'other'];
export type RequestStatus = 'open' | 'in_progress' | 'done' | 'cancelled';

export interface FacilityRequest {
  id: string;
  /** Klucz idempotencji (numer zgloszenia). */
  ref: string;
  site: string;
  category: RequestCategory;
  description: string;
  status: RequestStatus;
  reportedBy: string;
  closedBy: string | null;
  createdAt: string;
  closedAt: string | null;
}

export type LeaseDirection = 'lease_in' | 'lease_out';
export const LEASE_DIRECTIONS: readonly LeaseDirection[] = ['lease_in', 'lease_out'];

export interface Lease extends FlowItem {
  property: string;
  counterparty: string;
  direction: LeaseDirection;
  /** YYYY-MM-DD. */
  startDate: string;
  endDate: string;
  docRef: string;
}

export const FACILITIES_LEASE_INTENT = intentSubject('facilities', 'lease');
export const FACILITIES_AGENT_ID = '00000000-0000-4000-8000-000000005310';
