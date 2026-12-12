import { intentSubject } from '@acos/contracts';

// W52 Task 3: produkcja (BOM, zlecenia, plan, rozliczenie). Bez cen, walut i jednostek: wyrob i komponent to kody referencyjne.
// Uruchomienie i zamkniecie zlecenia to zawsze decyzja czlowieka (agent przygotowuje propozycje).

export const REF = /^[A-Za-z0-9:_./-]{1,100}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_QTY = 1_000_000;
export const MAX_BOM_LINES = 50;
export const MAX_COMPONENT_QTY = 100_000;

export const PRODUCTION_RELEASE_INTENT = intentSubject('production', 'release');
export const PRODUCTION_CLOSE_INTENT = intentSubject('production', 'close');
export const PRODUCTION_AGENT_ID = '00000000-0000-4000-8000-000000095301';

export type ProdOrderStatus = 'draft' | 'planned' | 'release_proposed' | 'released' | 'closed';

export interface BomLine {
  componentRef: string;
  qty: number;
}
export interface Bom {
  id: string;
  ref: string;
  productRef: string;
  lines: BomLine[];
  createdAt: string;
}
export interface ProdOrder {
  id: string;
  ref: string;
  bomId: string;
  qty: number;
  plannedStart: string | null;
  plannedEnd: string | null;
  status: ProdOrderStatus;
  releasedBy: string | null;
  closedBy: string | null;
  dispatchRef: string | null;
  producedQty: number | null;
  scrapQty: number | null;
  createdAt: string;
}
export interface Settlement {
  orderId: string;
  componentRef: string;
  consumedQty: number;
}
export interface Actor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export type ProductionErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT' | 'DISPATCH_FAILED';
export class ProductionError extends Error {
  constructor(
    readonly code: ProductionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProductionError';
  }
}
