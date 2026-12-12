import type { IngestOutcome, InvoiceIngestService } from './service.js';

/** Tresc maila z fakturami: zrodlo pomocnicze, zawsze untrusted. */
export const ingestImapMessage = (svc: InvoiceIngestService, bodyText: string, messageRef: string, correlationId: string): Promise<IngestOutcome> =>
  svc.ingestText('imap', bodyText, messageRef, correlationId);
