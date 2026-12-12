import { parseFa3 } from './fa3-parser.js';
import type { InvoiceMetadata, InvoiceQuery, InvoiceSource } from './types.js';

export interface XmlFileEntry {
  /** Numer KSeF lub identyfikator pliku. */
  id: string;
  xml: string;
}

/**
 * Adapter `ksef-xml-file` (ADR-0011): faktury XML FA(3) dostarczone recznie lub z eksportu.
 * Dziala w pelni niezaleznie od API KSeF i od sieci. Zrodlo plikow (katalog, upload)
 * dostarcza wywolujacy jako liste wpisow, adapter nie dotyka dysku.
 */
export class XmlFileSource implements InvoiceSource {
  readonly name = 'ksef-xml-file';
  constructor(private readonly entries: readonly XmlFileEntry[]) {}

  async list(q: InvoiceQuery): Promise<InvoiceMetadata[]> {
    const out: InvoiceMetadata[] = [];
    for (const e of this.entries) {
      const inv = parseFa3(e.xml, e.id);
      if (inv.issueDate < q.from || inv.issueDate > q.to) continue;
      out.push({
        ksefNumber: e.id,
        invoiceNumber: inv.number,
        issueDate: inv.issueDate,
        sellerNip: inv.seller.nip ?? '',
        grossMinor: inv.grossMinor,
        currency: inv.currency,
      });
    }
    return out;
  }

  async fetchXml(id: string): Promise<string> {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw new Error(`brak pliku faktury ${id}`);
    return e.xml;
  }
}
