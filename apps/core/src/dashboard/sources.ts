import type { LedgerService } from '../ledger/service.js';
import { DEFAULT_ACCOUNTS } from '../ledger/types.js';
import type { CollectionsService } from '../collections/service.js';
import type { DashboardSources } from './routes.js';

/**
 * Zrodla Pulpitu z realnych modulow (ksiega, windykacja). Modul wylaczony = brak zrodla (Pulpit pokaze stan pusty).
 * Przychod = Ma minus Wn na koncie przychodow z ZAKSIEGOWANYCH zapisow okresu (szkice sie nie licza).
 */
export function createDashboardSources(m: {
  ledger?: Pick<LedgerService, 'trialBalance'> | undefined;
  collections?: Pick<CollectionsService, 'listOverdue' | 'listOpenReceivables'> | undefined;
  revenueAccount?: string;
}): DashboardSources {
  const account = m.revenueAccount ?? DEFAULT_ACCOUNTS.revenue;
  const sources: DashboardSources = {};
  const ledger = m.ledger;
  if (ledger) {
    sources.revenueMinor = async (period) => {
      const { rows } = await ledger.trialBalance(period);
      const r = rows.find((x) => x.accountCode === account);
      return r ? r.creditMinor - r.debitMinor : 0;
    };
  }
  const collections = m.collections;
  if (collections) {
    sources.receivables = async (asOf) => {
      const open = await collections.listOpenReceivables();
      const overdue = await collections.listOverdue(asOf);
      return { openCount: open.length, openMinor: open.reduce((s, r) => s + r.balanceMinor, 0), overdueCount: overdue.length };
    };
  }
  return sources;
}
