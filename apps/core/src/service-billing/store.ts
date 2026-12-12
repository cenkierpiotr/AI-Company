import type { Queryable } from '../safety/counter-store.js';
import { InMemoryTable, PgTable, type Table } from '../table-kit/table.js';
import type { InvoiceDraft, InvoiceDraftLine, RateCard, TimeEntry } from './types.js';

export interface ServiceBillingStore {
  rates: Table<RateCard>;
  entries: Table<TimeEntry>;
  drafts: Table<InvoiceDraft>;
  lines: Table<InvoiceDraftLine>;
}

export class InMemoryServiceBillingStore implements ServiceBillingStore {
  readonly rates = new InMemoryTable<RateCard>(['clientRef', 'role', 'validFrom']);
  readonly entries = new InMemoryTable<TimeEntry>(['entryKey']);
  readonly drafts = new InMemoryTable<InvoiceDraft>(['clientRef', 'periodFrom', 'periodTo']);
  readonly lines = new InMemoryTable<InvoiceDraftLine>(['draftId', 'entryId', 'description']);
}

export class PgServiceBillingStore implements ServiceBillingStore {
  readonly rates: Table<RateCard>;
  readonly entries: Table<TimeEntry>;
  readonly drafts: Table<InvoiceDraft>;
  readonly lines: Table<InvoiceDraftLine>;
  constructor(db: Queryable) {
    this.rates = new PgTable<RateCard>(db, 'sb_rate_cards', ['clientRef', 'role', 'validFrom']);
    this.entries = new PgTable<TimeEntry>(db, 'sb_time_entries', ['entryKey']);
    this.drafts = new PgTable<InvoiceDraft>(db, 'sb_invoice_drafts', ['clientRef', 'periodFrom', 'periodTo']);
    this.lines = new PgTable<InvoiceDraftLine>(db, 'sb_invoice_draft_lines', ['draftId', 'entryId', 'description']);
  }
}
