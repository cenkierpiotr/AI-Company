// Porty modulu service-billing. Faktury NIE wystawia ten modul: szkic trafia do adaptera (ksef/ledger) wylacznie po zatwierdzeniu czlowieka.

export interface InvoiceDraftHandoff {
  draftId: string;
  clientRef: string;
  periodFrom: string;
  periodTo: string;
  currency: 'PLN';
  netMinor: number;
  vatRateBp: number;
  vatMinor: number;
  grossMinor: number;
  lines: { description: string; amountMinor: number }[];
}

/** Przekazanie szkicu faktury (tryb draft, ADR-0023). Idempotentne po draftId: ten sam szkic zwraca ten sam externalRef. */
export interface InvoiceDraftPort {
  handOff(d: InvoiceDraftHandoff): Promise<{ externalRef: string }>;
}

export class FakeInvoiceDraftSink implements InvoiceDraftPort {
  readonly received = new Map<string, InvoiceDraftHandoff & { externalRef: string }>();
  calls = 0;
  private n = 0;
  async handOff(d: InvoiceDraftHandoff): Promise<{ externalRef: string }> {
    this.calls += 1;
    const ex = this.received.get(d.draftId);
    if (ex) return { externalRef: ex.externalRef };
    this.n += 1;
    const externalRef = `00000000-0000-4000-8000-${String(800000 + this.n).padStart(12, '0')}`;
    this.received.set(d.draftId, { ...d, externalRef });
    return { externalRef };
  }
}
