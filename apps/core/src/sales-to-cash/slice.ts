import { z } from 'zod';
import { EVT_LEAD_RECEIVED, EVT_ORDER_PLACED, type Envelope } from '@acos/contracts';
import type { CrmService } from '../crm/service.js';
import type { LedgerService } from '../ledger/service.js';
import type { SalesInvoicingService } from '../sales-invoicing/service.js';

// Pionowy plaster sprzedaz -> gotowka (luka 3 z audytu 07.12), WYLACZNIE tryb draft:
//   evt.lead.received -> firma/kontakt/deal CRM -> kwalifikacja -> szkic oferty (decyzja czlowieka w inboxie)
//   evt.order.placed  -> szkic faktury (decyzja czlowieka w inboxie) -> szkic wpisu ksiegowego (zaksiegowanie: czlowiek)
// Nic nie wychodzi na zewnatrz, nic nie jest zatwierdzane ani ksiegowane bez czlowieka. Idempotentne po kluczach zdarzen.

export { EVT_LEAD_RECEIVED, EVT_ORDER_PLACED };
export const SALES_TO_CASH_ACTOR = { kind: 'system', id: 'sales-to-cash' } as const;

/** Flaga plastra, domyslnie wylaczona (tylko jawne =1). */
export const isSalesToCashEnabled = (env: Record<string, string | undefined>): boolean => env['ACOS_SALES_TO_CASH_ENABLED'] === '1';

const LeadSchema = z.strictObject({
  leadRef: z.string().min(1).max(100),
  companyName: z.string().min(1).max(200),
  nip: z.string().max(20).optional(),
  subjectId: z.string().min(1).max(100),
  piiRef: z.string().min(1).max(100),
});

const LineSchema = z.strictObject({
  description: z.string().min(1).max(300),
  quantity: z.number().positive(),
  unitNetMinor: z.number().int().nonnegative(),
  vatPercent: z.number().min(0).max(100),
});

const OrderSchema = z.strictObject({
  orderRef: z.string().min(1).max(100),
  companyId: z.string().min(1),
  dealId: z.string().min(1).optional(),
  lines: z.array(LineSchema).min(1),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export type SliceResult =
  | { status: 'ignored' }
  | { status: 'invalid'; reason: string }
  | { status: 'offer_drafted'; dealId: string; offerId: string; created: boolean }
  | { status: 'blocked'; reason: string }
  | { status: 'invoice_and_ledger_drafted'; invoiceId: string; entryId: string; invoiceCreated: boolean; entryCreated: boolean };

export interface SalesToCashDeps {
  crm: Pick<CrmService, 'upsertCompany' | 'upsertContact' | 'createDeal' | 'qualify' | 'draftOffer' | 'getDeal'>;
  invoicing: Pick<SalesInvoicingService, 'draftInvoice'>;
  ledger: Pick<LedgerService, 'draftFromSalesInvoice'>;
}

export class SalesToCashSlice {
  constructor(private readonly d: SalesToCashDeps) {}

  /** Adapter dla ProcessEventConsumer.onEvent. */
  readonly onEvent = async (env: Envelope): Promise<void> => {
    await this.handle(env);
  };

  async handle(env: Envelope): Promise<SliceResult> {
    if (env.type === EVT_LEAD_RECEIVED) return this.onLead(env);
    if (env.type === EVT_ORDER_PLACED) return this.onOrder(env);
    return { status: 'ignored' };
  }

  private async onLead(env: Envelope): Promise<SliceResult> {
    const p = LeadSchema.safeParse(env.payload);
    if (!p.success) return { status: 'invalid', reason: 'lead: niepoprawny ladunek' };
    const company = await this.d.crm.upsertCompany({ name: p.data.companyName, ...(p.data.nip ? { nip: p.data.nip } : {}) });
    const contact = await this.d.crm.upsertContact({ companyId: company.id, subjectId: p.data.subjectId, piiRef: p.data.piiRef });
    const { deal } = await this.d.crm.createDeal({ companyId: company.id, contactId: contact.id, idempotencyKey: `lead:${p.data.leadRef}` });
    await this.d.crm.qualify(deal.id);
    const { offer, created } = await this.d.crm.draftOffer(deal.id);
    return { status: 'offer_drafted', dealId: deal.id, offerId: offer.id, created };
  }

  private async onOrder(env: Envelope): Promise<SliceResult> {
    const p = OrderSchema.safeParse(env.payload);
    if (!p.success) return { status: 'invalid', reason: 'zamowienie: niepoprawny ladunek' };
    if (p.data.dealId) {
      const deal = await this.d.crm.getDeal(p.data.dealId);
      if (!deal) return { status: 'blocked', reason: 'nieznany deal' };
      if (deal.stage !== 'offer_approved' && deal.stage !== 'won') return { status: 'blocked', reason: 'oferta nie zostala zatwierdzona przez czlowieka' };
    }
    const { invoice, created } = await this.d.invoicing.draftInvoice(
      {
        buyerRef: p.data.companyId,
        ...(p.data.dealId ? { dealRef: p.data.dealId } : {}),
        orderRef: p.data.orderRef,
        lines: p.data.lines,
        issueDate: p.data.issueDate,
        dueDate: p.data.dueDate,
        idempotencyKey: `order:${p.data.orderRef}`,
      },
      SALES_TO_CASH_ACTOR,
    );
    const ledger = await this.d.ledger.draftFromSalesInvoice(
      { invoiceId: invoice.id, buyerRef: invoice.buyerRef, netMinor: invoice.netMinor, vatMinor: invoice.vatMinor, bookedOn: invoice.issueDate },
      SALES_TO_CASH_ACTOR,
    );
    return { status: 'invoice_and_ledger_drafted', invoiceId: invoice.id, entryId: ledger.entry.id, invoiceCreated: created, entryCreated: ledger.created };
  }
}
