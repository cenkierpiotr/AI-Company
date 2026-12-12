import { intentSubject } from '@acos/contracts';

// W52 Task 4: utrzymanie ruchu (aktywa, plany przegladow, zlecenia serwisowe). Bez cen, walut i danych osobowych: aktywo to kod referencyjny.
// Zatrzymanie aktywa (przestoj) i zamkniecie zlecenia to zawsze decyzja czlowieka; agent przygotowuje propozycje.

export const REF = /^[A-Za-z0-9:_./-]{1,100}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_CADENCE_DAYS = 3650;
export const MAX_DUE_WINDOW_DAYS = 365;

export const MAINTENANCE_DOWNTIME_INTENT = intentSubject('maintenance', 'downtime');
export const MAINTENANCE_AGENT_ID = '00000000-0000-4000-8000-000000095401';

export type AssetKind = 'machine' | 'vehicle' | 'building' | 'tool';
export type WorkOrderKind = 'corrective' | 'preventive';
export type WorkOrderPriority = 'low' | 'normal' | 'high';
export type WorkOrderStatus = 'reported' | 'planned' | 'downtime_proposed' | 'scheduled' | 'done';

export interface Asset {
  id: string;
  ref: string;
  kind: AssetKind;
  createdAt: string;
}
export interface InspectionPlan {
  id: string;
  ref: string;
  assetId: string;
  cadenceDays: number;
  nextDue: string;
  lastDone: string | null;
  createdAt: string;
}
export interface WorkOrder {
  id: string;
  ref: string;
  assetId: string;
  kind: WorkOrderKind;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  plannedDate: string | null;
  approvedBy: string | null;
  completedBy: string | null;
  dispatchRef: string | null;
  createdAt: string;
}
export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export type MaintenanceErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT' | 'DISPATCH_FAILED';
export class MaintenanceError extends Error {
  constructor(
    readonly code: MaintenanceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'MaintenanceError';
  }
}
