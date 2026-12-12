// Minima retencji wynikajace z polskiego prawa (G, audyt 2026-12-07). Wartosci w dniach.
// Podstawy i uzasadnienie: docs/compliance/retencja-ustawowa.md (wymaga przegladu prawnika).
// Terminy ustawowe licza sie zwykle od konca roku kalendarzowego, dlatego do pelnych lat
// doliczamy 365 dni zapasu (okres liczony od zdarzenia, nie od konca roku).

const YEAR = 365;

export const RETENTION_YEAR_BUFFER_DAYS = YEAR;

/** Ksiegi rachunkowe, dokumenty ksiegowe, faktury: 5 lat od konca roku obrotowego (ustawa o rachunkowosci art. 74; ordynacja podatkowa art. 70). */
export const ACCOUNTING_MIN_RETENTION_DAYS = 5 * YEAR + YEAR;

/** Dokumentacja pracownicza i placowa (zatrudnieni od 2019): 10 lat od konca roku zakonczenia stosunku pracy (KP art. 94 pkt 9b; ustawa o SUS art. 125a). */
export const PAYROLL_MIN_RETENTION_DAYS = 10 * YEAR + YEAR;

/** Dokumentacja powypadkowa: 10 lat (rozporzadzenie w sprawie ustalania okolicznosci i przyczyn wypadkow przy pracy). */
export const ACCIDENT_MIN_RETENTION_DAYS = 10 * YEAR + YEAR;

/** Gorna granica retencji akt placowych: 50 lat (zatrudnieni przed 2019 bez raportu ZUS RIA). */
export const PAYROLL_MAX_RETENTION_DAYS = 50 * YEAR;

/** Rejestr minimow per klasa dokumentu (retention_class); do testow i dokumentacji. */
export const STATUTORY_RETENTION_MINIMUMS: Readonly<Record<string, { days: number; basis: string }>> = {
  accounting: { days: ACCOUNTING_MIN_RETENTION_DAYS, basis: 'ustawa o rachunkowosci art. 74; ordynacja podatkowa art. 70' },
  payroll: { days: PAYROLL_MIN_RETENTION_DAYS, basis: 'KP art. 94 pkt 9b; ustawa o SUS art. 125a' },
  personnel_file: { days: PAYROLL_MIN_RETENTION_DAYS, basis: 'KP art. 94 pkt 9b' },
  accident_documentation: { days: ACCIDENT_MIN_RETENTION_DAYS, basis: 'rozporzadzenie w sprawie wypadkow przy pracy' },
};

/** Zwraca wartosc, gdy jest calkowita i w [min, max]; w przeciwnym razie minimum (fail-safe, nigdy krocej niz ustawowo). */
export function clampRetentionDays(value: unknown, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : min;
}
