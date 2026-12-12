import { intentSubject } from '@acos/contracts';
// W48 Task 5: typy ksiegi glownej. Kwoty to calkowite jednostki podstawowe (bez walut), daty ISO, kontrahent to nieprzejrzysta referencja.

export type AccountKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export const ACCOUNT_KINDS: readonly AccountKind[] = ['asset', 'liability', 'equity', 'revenue', 'expense'];
export type Side = 'debit' | 'credit';
export type EntryStatus = 'draft' | 'posted';
export type SourceKind = 'manual' | 'p2p' | 'bank' | 'reversal';
export type OpenItemKind = 'receivable' | 'payable';
export type OpenItemStatus = 'pending' | 'open' | 'settled';
export type OpenItemEffect = 'activate' | 'settle';
export type BankLineStatus = 'imported' | 'matched' | 'unmatched';
export type CloseStatus = 'pending' | 'approved' | 'rejected';
export type ActorKind = 'human' | 'agent' | 'system';

export interface Account {
  code: string;
  name: string;
  kind: AccountKind;
  active: boolean;
  createdAt: string;
}

export interface Period {
  period: string;
  status: 'open' | 'closed';
  closedBy: string | null;
  closedAt: string | null;
}

export interface Line {
  lineNo: number;
  accountCode: string;
  side: Side;
  amountMinor: number;
}

export interface Entry {
  id: string;
  period: string;
  bookedOn: string;
  description: string;
  sourceKind: SourceKind;
  sourceRef: string;
  status: EntryStatus;
  reversesEntryId: string | null;
  openItemId: string | null;
  openItemEffect: OpenItemEffect | null;
  settleMinor: number | null;
  createdBy: string;
  createdByKind: ActorKind;
  createdAt: string;
  postedBy: string | null;
  postedAt: string | null;
  lines: Line[];
}

export interface OpenItem {
  id: string;
  partnerRef: string;
  kind: OpenItemKind;
  docRef: string;
  amountMinor: number;
  openMinor: number;
  dueDate: string;
  status: OpenItemStatus;
  entryId: string | null;
  createdAt: string;
}

export interface BankLine {
  id: string;
  statementRef: string;
  lineRef: string;
  bookedOn: string;
  /** Wplyw > 0, wyplyw < 0. */
  amountMinor: number;
  reference: string;
  status: BankLineStatus;
  openItemId: string | null;
  entryId: string | null;
  importedAt: string;
}

export interface CloseRequest {
  period: string;
  status: CloseStatus;
  requestedBy: string;
  intentId: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface TrialRow {
  accountCode: string;
  debitMinor: number;
  creditMinor: number;
}

/** Konta uzywane przez automatyczne szkice (P2P, wyciag). Konfigurowalne w serwisie. */
export interface LedgerAccounts {
  bank: string;
  receivable: string;
  payable: string;
  vat: string;
  /** Przychody ze sprzedazy (zapis ze sprzedazy fakturowanej). */
  revenue: string;
  /** VAT nalezny (sprzedaz). */
  vatDue: string;
}
export const DEFAULT_ACCOUNTS: LedgerAccounts = { bank: '130', receivable: '201', payable: '202', vat: '221', revenue: '700', vatDue: '222' };

/** Przykladowy plan kont (firma Lumera, dane syntetyczne). */
export const SEED_CHART: ReadonlyArray<{ code: string; name: string; kind: AccountKind }> = [
  { code: '130', name: 'Rachunek bankowy', kind: 'asset' },
  { code: '201', name: 'Rozrachunki z odbiorcami', kind: 'asset' },
  { code: '202', name: 'Rozrachunki z dostawcami', kind: 'liability' },
  { code: '221', name: 'Podatek VAT naliczony', kind: 'asset' },
  { code: '222', name: 'Podatek VAT nalezny', kind: 'liability' },
  { code: '801', name: 'Kapital podstawowy', kind: 'equity' },
  { code: '401', name: 'Koszty uslug obcych', kind: 'expense' },
  { code: '700', name: 'Przychody ze sprzedazy', kind: 'revenue' },
];

/** Intencje: zawsze decyzja czlowieka. */
export const LEDGER_POST_INTENT = intentSubject('ledger', 'post');
export const LEDGER_CLOSE_INTENT = intentSubject('ledger', 'close');
export const LEDGER_AGENT_ID = '00000000-0000-4000-8000-000000000c20';
