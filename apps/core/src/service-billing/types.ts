import { intentSubject } from '@acos/contracts';
// W49 service-billing: rozliczenia uslug (T&M, ryczalt), szkice faktur. Kwoty w groszach (minor units, jak amountMinor w collections),
// waluta PLN. Klient tylko jako clientRef (bez danych osobowych). Modul NIGDY nie wystawia faktury (tryb draft, ADR-0023).

export const BILLING_CURRENCY = 'PLN' as const;
/** Stawka VAT w punktach bazowych (2300 = 23%); konfigurowalna stala. */
export const DEFAULT_VAT_RATE_BP = 2300;
export const MAX_MINUTES_PER_ENTRY = 1440;

export interface RateCard {
  id: string;
  clientRef: string;
  role: string;
  hourlyRateMinor: number;
  currency: typeof BILLING_CURRENCY;
  validFrom: string;
  validTo: string | null;
  createdAt: string;
}

export type TimeEntryStatus = 'draft' | 'approved' | 'invoiced';
export interface TimeEntry {
  id: string;
  /** Klucz idempotencji nadany przez wywolujacego (unikalny). */
  entryKey: string;
  projectId: string;
  clientRef: string;
  workedOn: string;
  minutes: number;
  role: string;
  description: string;
  billable: boolean;
  status: TimeEntryStatus;
  approvedBy: string | null;
  invoiceDraftId: string | null;
  createdAt: string;
  approvedAt: string | null;
}

export type InvoiceDraftStatus = 'draft' | 'approved' | 'handed_off';
export interface InvoiceDraft {
  id: string;
  clientRef: string;
  periodFrom: string;
  periodTo: string;
  currency: typeof BILLING_CURRENCY;
  netMinor: number;
  vatRateBp: number;
  vatMinor: number;
  grossMinor: number;
  status: InvoiceDraftStatus;
  approvedBy: string | null;
  externalRef: string | null;
  createdAt: string;
  approvedAt: string | null;
  handedOffAt: string | null;
}

export type DraftLineKind = 'time' | 'fixed';
export interface InvoiceDraftLine {
  id: string;
  draftId: string;
  kind: DraftLineKind;
  /** Wpis czasu (unikalny: jeden wpis tylko w jednej linii); null dla linii fixed. */
  entryId: string | null;
  description: string;
  minutes: number | null;
  rateMinor: number | null;
  amountMinor: number;
  createdAt: string;
}

export const BILLING_DRAFT_INTENT = intentSubject('service_billing', 'invoice_draft_approval');
export const BILLING_DRAFTER_ID = '00000000-0000-4000-8000-000000004933';

/**
 * Kwota linii T&M: minuty x stawka godzinowa / 60, zaokraglone do calych groszy "half up"
 * (od 0,5 grosza w gore), w arytmetyce calkowitej: floor((minuty * stawka + 30) / 60).
 */
export const lineAmountMinor = (minutes: number, hourlyRateMinor: number): number => Math.floor((minutes * hourlyRateMinor + 30) / 60);

/** VAT od sumy netto, half up do grosza: floor((netto * bp + 5000) / 10000). Brutto = netto + VAT. */
export const vatMinor = (netMinor: number, vatRateBp: number): number => Math.floor((netMinor * vatRateBp + 5000) / 10000);

export interface SettlementLine {
  entryId: string;
  description: string;
  minutes: number;
  rateMinor: number;
  amountMinor: number;
}
export interface Settlement {
  lines: SettlementLine[];
  /** Wpisy bez obowiazujacej stawki (nie sa rozliczone). */
  missingRate: string[];
  netMinor: number;
}

/** Wybiera stawke obowiazujaca w dniu: ta sama rola i klient, validFrom <= dzien <= validTo; przy wielu najpozniejsze validFrom. */
export const findRate = (cards: readonly RateCard[], clientRef: string, role: string, day: string): RateCard | undefined =>
  cards
    .filter((c) => c.clientRef === clientRef && c.role === role && c.validFrom <= day && (c.validTo === null || day <= c.validTo))
    .sort((a, b) => (a.validFrom < b.validFrom ? 1 : a.validFrom > b.validFrom ? -1 : 0))[0];

/**
 * Czysta funkcja rozliczenia T&M: bierze tylko wpisy approved + billable w okresie [from, to] dla klienta
 * (invoiced pomija, wiec brak podwojnego rozliczenia), mnozy przez stawke, zaokragla kazda linie osobno; netto = suma linii.
 */
export function settleTimeAndMaterial(entries: readonly TimeEntry[], cards: readonly RateCard[], clientRef: string, from: string, to: string): Settlement {
  const lines: SettlementLine[] = [];
  const missingRate: string[] = [];
  const eligible = entries
    .filter((e) => e.clientRef === clientRef && e.status === 'approved' && e.billable && e.minutes > 0 && e.workedOn >= from && e.workedOn <= to)
    .sort((a, b) => (a.workedOn < b.workedOn ? -1 : a.workedOn > b.workedOn ? 1 : a.entryKey < b.entryKey ? -1 : a.entryKey > b.entryKey ? 1 : 0));
  for (const e of eligible) {
    const rate = findRate(cards, clientRef, e.role, e.workedOn);
    if (!rate) {
      missingRate.push(e.id);
      continue;
    }
    lines.push({ entryId: e.id, description: `${e.workedOn} ${e.role}: ${e.description}`.slice(0, 500), minutes: e.minutes, rateMinor: rate.hourlyRateMinor, amountMinor: lineAmountMinor(e.minutes, rate.hourlyRateMinor) });
  }
  return { lines, missingRate, netMinor: lines.reduce((s, l) => s + l.amountMinor, 0) };
}
