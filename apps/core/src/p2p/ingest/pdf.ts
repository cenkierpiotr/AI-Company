import type { IngestOutcome, InvoiceIngestService } from './service.js';

/** Tekst wyciagniety z PDF faktury: zrodlo pomocnicze, zawsze untrusted. */
export const ingestPdfText = (svc: InvoiceIngestService, pdfText: string, blobRef: string, correlationId: string): Promise<IngestOutcome> =>
  svc.ingestText('pdf', pdfText, blobRef, correlationId);
