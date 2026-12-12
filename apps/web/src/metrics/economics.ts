// Widok "koszt na fakturę i czas na decyzję" (M3-T12). Dane zbiorcze, bez osób.
export interface EconomicsDto {
  report: {
    invoices: number;
    costPerInvoiceMinor: number | null;
    medianSecondsPerDecision: number | null;
    medianHumanSecondsPerInvoice: number | null;
    uneditedRate: number | null;
    timeSavedVsBaseline: number | null;
  };
  baseline: { count: number; meetsMinimum: boolean; medianSeconds: number | null; meanSeconds: number | null };
}

const NONE = 'brak danych';

export function formatMinor(minor: number | null): string {
  if (minor === null) return NONE;
  return `${(minor / 100).toFixed(2).replace('.', ',')} zł`;
}

export function formatSeconds(s: number | null): string {
  if (s === null) return NONE;
  const r = Math.round(s);
  return r >= 60 ? `${Math.floor(r / 60)} min ${r % 60} s` : `${r} s`;
}

function pct(v: number | null): string {
  return v === null ? NONE : `${Math.round(v * 100)}%`;
}

export function economicsRows(d: EconomicsDto): { label: string; value: string }[] {
  const min = 30;
  return [
    { label: 'Faktury w próbie', value: String(d.report.invoices) },
    { label: 'Koszt na fakturę', value: formatMinor(d.report.costPerInvoiceMinor) },
    { label: 'Mediana czasu na decyzję', value: formatSeconds(d.report.medianSecondsPerDecision) },
    { label: 'Mediana czasu człowieka na fakturę', value: formatSeconds(d.report.medianHumanSecondsPerInvoice) },
    { label: 'Zatwierdzenia bez edycji', value: pct(d.report.uneditedRate) },
    { label: 'Oszczędność czasu wobec bazy', value: pct(d.report.timeSavedVsBaseline) },
    {
      label: 'Pomiar bazowy',
      value: `${d.baseline.count} z ${min}${d.baseline.meetsMinimum ? '' : ' (za mało)'}`,
    },
  ];
}

/** Karty: jedna liczba i jedno zdanie wyjaśnienia (UX-21). */
export function economicsCards(d: EconomicsDto): { key: string; title: string; value: string; text: string }[] {
  const r = d.report;
  const min = 30;
  return [
    { key: 'inv', title: 'Sprawdzone faktury', value: String(r.invoices), text: 'Tyle faktur objęto pomiarem.' },
    { key: 'dec', title: 'Czas jednej decyzji', value: formatSeconds(r.medianSecondsPerDecision), text: 'Typowy czas, po którym zapada decyzja.' },
    { key: 'hum', title: 'Twój czas na fakturę', value: formatSeconds(r.medianHumanSecondsPerInvoice), text: 'Tyle zwykle poświęcasz jednej fakturze.' },
    { key: 'un', title: 'Zatwierdzone bez poprawek', value: pct(r.uneditedRate), text: 'Tyle propozycji agenta przyjęto bez zmian.' },
    { key: 'sav', title: 'Zaoszczędzony czas', value: pct(r.timeSavedVsBaseline), text: 'O tyle szybciej niż przed wdrożeniem agentów.' },
    {
      key: 'base',
      title: 'Pomiar przed wdrożeniem',
      value: d.baseline.meetsMinimum ? 'Wystarczy' : `${d.baseline.count} z ${min}`,
      text: d.baseline.meetsMinimum ? `Zebrano ${d.baseline.count} pomiarów, a wymagane minimum to ${min}.` : `Potrzeba jeszcze ${Math.max(0, min - d.baseline.count)} pomiarów, by porównanie było wiarygodne.`,
    },
  ];
}
