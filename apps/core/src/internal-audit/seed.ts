import type { Severity } from './types.js';

/** Dane syntetyczne firmy Lumera (bez danych osobowych): plan audytow i ustalenia do demo i testow. */
export const LUMERA_AUDITS: ReadonlyArray<{ title: string; scope: string }> = [
  { title: 'Audyt dostępu do systemów i podziału obowiązków', scope: 'Ocena nadawania, zmiany i odbierania uprawnień oraz zgodności z zasadą minimalnych uprawnień.' },
  { title: 'Audyt procesu płatności i zamknięcia miesiąca', scope: 'Przegląd zatwierdzeń płatności, uzgodnień i kompletności zamknięcia okresu.' },
  { title: 'Audyt kopii zapasowych i retencji danych', scope: 'Weryfikacja testów odtwarzania, ochrony kopii oraz zgodności retencji z polityką.' },
];

export const LUMERA_FINDINGS: ReadonlyArray<{ title: string; severity: Severity; action: string }> = [
  { title: 'Niepełna weryfikacja uprawnień po zmianach organizacyjnych', severity: 'high', action: 'Wprowadzić obowiązkowy przegląd uprawnień po każdej zmianie roli i udokumentować wynik.' },
  { title: 'Brak konsekwentnego potwierdzania drugiego zatwierdzenia płatności', severity: 'high', action: 'Wdrożyć kontrolę kompletności zatwierdzeń w miesięcznym raporcie płatności.' },
  { title: 'Testy kopii zapasowych nie obejmują wszystkich systemów krytycznych', severity: 'medium', action: 'Rozszerzyć plan testów odtwarzania o wszystkie systemy krytyczne i aktualizować wyniki.' },
  { title: 'Nieaktualny rejestr okresów retencji dla części zbiorów', severity: 'medium', action: 'Uporządkować rejestr retencji i przypisać odpowiedzialność za jego przegląd.' },
];
