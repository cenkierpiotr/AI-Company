import type { InvoiceQuery, InvoiceSource } from '@acos/ksef-read';
import type { BatchResult, InvoiceIngestService } from './service.js';

/** KSeF (lub plik FA(3)) jako zrodlo prawdy. */
export const ingestKsef = (svc: InvoiceIngestService, source: InvoiceSource, query: InvoiceQuery, correlationId: string, origin: 'ksef' | 'file' = 'ksef'): Promise<BatchResult> =>
  svc.ingestFromSource(source, query, origin, correlationId);
