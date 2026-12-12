import { intentSubject } from '@acos/contracts';

// W52 Task 1-2: zakupy (zapotrzebowanie, RFQ, zamowienie, ocena dostawcow, umowy zakupowe). Bez cen, walut i danych osobowych:
// dostawca i towar to kody referencyjne. Zamowienie i podpis umowy to zawsze decyzja czlowieka (intent + approval).
// Spojnosc z P2P: `poRef` zamowienia jest numerem, ktory pozniej pojawia sie w imporcie PO (purchase_orders.po_number) i w dopasowaniu 3-way.

export const REF = /^[A-Za-z0-9:_./-]{1,100}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_QTY = 1_000_000;
export const MAX_SUPPLIERS_PER_RFQ = 10;
/** Ocena ponizej progu oznacza w intencji zamowienia flage `low_score` (decyzja nadal czlowieka). */
export const LOW_SCORE_THRESHOLD = 40;

export const PROCUREMENT_ORDER_INTENT = intentSubject('procurement', 'order');
export const PROCUREMENT_CONTRACT_INTENT = intentSubject('procurement', 'contract_sign');
export const PROCUREMENT_AGENT_ID = '00000000-0000-4000-8000-000000095201';

export type RequisitionStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'ordered';
export type RfqStatus = 'draft' | 'sent';
export type OrderStatus = 'draft' | 'approved' | 'rejected' | 'sent';
export type ContractStatus = 'draft' | 'signature_proposed' | 'signed' | 'terminated';

export interface Requisition {
  id: string;
  ref: string;
  itemRef: string;
  qty: number;
  requestedBy: string;
  status: RequisitionStatus;
  decidedBy: string | null;
  createdAt: string;
}

export interface Rfq {
  id: string;
  requisitionId: string;
  supplierRefs: string[];
  status: RfqStatus;
  sentBy: string | null;
  createdAt: string;
}

export interface Quote {
  rfqId: string;
  supplierRef: string;
  leadTimeDays: number;
  createdAt: string;
}

export interface PurchaseOrder {
  id: string;
  poRef: string;
  requisitionId: string;
  rfqId: string;
  supplierRef: string;
  status: OrderStatus;
  decidedBy: string | null;
  dispatchRef: string | null;
  createdAt: string;
}

export interface SupplierScore {
  supplierRef: string;
  period: string;
  onTimePct: number;
  qualityPct: number;
  score: number;
  createdAt: string;
}

export interface PurchaseContract {
  id: string;
  ref: string;
  supplierRef: string;
  validFrom: string;
  validTo: string;
  status: ContractStatus;
  signedBy: string | null;
  createdAt: string;
}

export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export type ProcurementErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT' | 'SUPPLIER_NOT_VERIFIED' | 'DISPATCH_FAILED';
export class ProcurementError extends Error {
  constructor(
    readonly code: ProcurementErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProcurementError';
  }
}
