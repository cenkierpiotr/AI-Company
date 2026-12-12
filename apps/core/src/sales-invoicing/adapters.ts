import type { CollectionsService } from '../collections/service.js';
import type { CrmService } from '../crm/service.js';
import type { CrmLookup, ReceivablesPort } from './ports.js';

/** Realny adapter CRM: nabywca istnieje, gdy firma jest w magazynie CRM (zastepuje FakeCrmLookup). */
export class CrmCompanyLookup implements CrmLookup {
  constructor(private readonly crm: Pick<CrmService, 'getCompany'>) {}
  async companyExists(companyId: string): Promise<boolean> {
    return (await this.crm.getCompany(companyId)) !== null;
  }
}

/**
 * Realny adapter windykacji: rejestruje naleznosc w magazynie CollectionsService (zastepuje FakeReceivables).
 * Idempotentny po numerze faktury: ponowna rejestracja zwraca istniejaca naleznosc.
 */
export class CollectionsReceivablesAdapter implements ReceivablesPort {
  constructor(private readonly collections: Pick<CollectionsService, 'addReceivable' | 'findByInvoiceNumber'>) {}
  async register(input: { debtorRef: string; invoiceNumber: string; amountMinor: number; dueDate: string }): Promise<{ receivableId: string }> {
    const created = await this.collections.addReceivable(input);
    if (created) return { receivableId: created.id };
    const existing = await this.collections.findByInvoiceNumber(input.invoiceNumber);
    if (!existing) throw new Error(`Nie mozna zarejestrowac naleznosci dla faktury ${input.invoiceNumber}`);
    return { receivableId: existing.id };
  }
}
