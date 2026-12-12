// W48 Task 7: porty modulu sprzedazy fakturowanej. Adaptery fake do testow; produkcyjne wpina integrator w core.

/** CRM: czy firma-nabywca istnieje. */
export interface CrmLookup {
  companyExists(companyId: string): Promise<boolean>;
}

/** Windykacja: rejestracja naleznosci z zatwierdzonej faktury (idempotentna po numerze faktury). */
export interface ReceivablesPort {
  register(input: { debtorRef: string; invoiceNumber: string; amountMinor: number; dueDate: string }): Promise<{ receivableId: string }>;
}

/** KSeF: wylacznie sandbox. Wolany tylko po zatwierdzeniu czlowieka (approvedBy niepuste). */
export interface KsefInvoicePort {
  submitSandbox(req: { invoiceRef: string; xml: string; approvedBy: string; corrects?: string }): Promise<{ ksefRef: string; reused: boolean }>;
}

export class FakeCrmLookup implements CrmLookup {
  constructor(readonly companies: Set<string> = new Set()) {}
  async companyExists(id: string): Promise<boolean> {
    return this.companies.has(id);
  }
}

export class FakeReceivables implements ReceivablesPort {
  readonly registered = new Map<string, { receivableId: string; debtorRef: string; amountMinor: number; dueDate: string }>();
  private n = 0;
  async register(input: { debtorRef: string; invoiceNumber: string; amountMinor: number; dueDate: string }): Promise<{ receivableId: string }> {
    const prior = this.registered.get(input.invoiceNumber);
    if (prior) return { receivableId: prior.receivableId };
    this.n += 1;
    const receivableId = `00000000-0000-4000-8000-${String(900000 + this.n).padStart(12, '0')}`;
    this.registered.set(input.invoiceNumber, { receivableId, debtorRef: input.debtorRef, amountMinor: input.amountMinor, dueDate: input.dueDate });
    return { receivableId };
  }
}

export class FakeKsefInvoicePort implements KsefInvoicePort {
  readonly calls: Array<{ invoiceRef: string; approvedBy: string; corrects?: string }> = [];
  failNext = false;
  async submitSandbox(req: { invoiceRef: string; xml: string; approvedBy: string; corrects?: string }): Promise<{ ksefRef: string; reused: boolean }> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('KSeF sandbox: odrzucono');
    }
    const prior = this.calls.find((c) => c.invoiceRef === req.invoiceRef);
    if (prior) return { ksefRef: `SANDBOX-${req.invoiceRef}`, reused: true };
    this.calls.push(req.corrects === undefined ? { invoiceRef: req.invoiceRef, approvedBy: req.approvedBy } : { invoiceRef: req.invoiceRef, approvedBy: req.approvedBy, corrects: req.corrects });
    return { ksefRef: `SANDBOX-${req.invoiceRef}`, reused: false };
  }
}
