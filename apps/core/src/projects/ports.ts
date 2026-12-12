import { createHash } from 'node:crypto';
import type { BudgetCategory } from './types.js';

/** Wpis kosztu z ksiegi glownej przypisany do projektu (kwoty w jednostkach minor, bez waluty). */
export interface LedgerCostEntry {
  entryRef: string;
  category: BudgetCategory;
  amountMinor: number;
}

/** Port ksiegi (ledger buduje inny zespol): modul projects tylko CZYTA koszty rzeczywiste. */
export interface LedgerPort {
  listProjectCosts(projectRef: string): Promise<LedgerCostEntry[]>;
}

export class FakeLedgerPort implements LedgerPort {
  readonly entries = new Map<string, LedgerCostEntry[]>();
  failNext = false;
  add(projectRef: string, e: LedgerCostEntry): void {
    this.entries.set(projectRef, [...(this.entries.get(projectRef) ?? []), e]);
  }
  async listProjectCosts(projectRef: string): Promise<LedgerCostEntry[]> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('ledger niedostepny');
    }
    return [...(this.entries.get(projectRef) ?? [])];
  }
}

export interface InvoiceDraftRequest {
  projectRef: string;
  acceptanceRef: string;
  amountMinor: number;
  idempotencyKey: string;
}
export interface InvoiceDraftReceipt {
  draftRef: string;
  reused: boolean;
}

/** Port fakturowania: tylko SZKIC faktury (tryb draft). Wystawienie to osobna decyzja czlowieka poza modulem. */
export interface InvoicingPort {
  createDraft(req: InvoiceDraftRequest): Promise<InvoiceDraftReceipt>;
}

export class FakeInvoicingPort implements InvoicingPort {
  readonly drafts = new Map<string, { req: InvoiceDraftRequest; draftRef: string }>();
  async createDraft(req: InvoiceDraftRequest): Promise<InvoiceDraftReceipt> {
    if (!Number.isInteger(req.amountMinor) || req.amountMinor < 1) throw new Error('kwota musi byc dodatnia calkowita');
    const ex = this.drafts.get(req.idempotencyKey);
    if (ex) return { draftRef: ex.draftRef, reused: true };
    const draftRef = `fv-draft-${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 12)}`;
    this.drafts.set(req.idempotencyKey, { req, draftRef });
    return { draftRef, reused: false };
  }
}
